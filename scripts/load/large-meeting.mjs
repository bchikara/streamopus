#!/usr/bin/env node
// Large meeting load measurement (docs/LARGE_MEETINGS.md). One real Cue client (headless Chrome,
// signed in as the e2e host) starts a meeting and enters it; `lk perf load-test` adds N simulated
// publishers (simulcast video, optional audio) to the meeting's LiveKit room. Over a fixed window it
// measures, for that one client:
//   - CPU of the whole browser process tree (cumulative CPU time over wall time, all cores = 100% each)
//   - inbound media bitrate (sum of bytesReceived on every subscribed track's receiver, getStats)
//   - subscriptions (video, audio) and publishers seen
// and the LiveKit server's CPU over the same window. Mode `plan` is Cue's large-meeting receive plan;
// mode `all` subscribes every track at the full layer (what a naive client would do), for comparison.
//
//   node scripts/load/large-meeting.mjs --publishers 20 --mode plan --window 20 [--width 1600 --height 1000]
//
// Env: BASE (https://localhost:3613), API (https://localhost:8613), LK_URL (http://localhost:7613),
// LIVEKIT_API_KEY/SECRET (devkey/secret), LK_BIN (lk), LIVEKIT_PID (the server's pid, for its CPU),
// E2E_EMAIL/E2E_PASSWORD (the throwaway e2e host), AUDIO=1 to make every publisher publish audio too.
// Never point it at a real account or a shared LiveKit.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from '@playwright/test';

const arg = (name, d) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : d; };
const N = Number(arg('publishers', '20'));
const MODE = arg('mode', 'plan');
const WINDOW = Number(arg('window', '20'));
const WIDTH = Number(arg('width', '1600'));
const HEIGHT = Number(arg('height', '1000'));
const BASE = process.env.BASE ?? 'https://localhost:3613';
const LK_URL = process.env.LK_URL ?? 'http://localhost:7613';
const KEY = process.env.LIVEKIT_API_KEY ?? 'devkey';
const SECRET = process.env.LIVEKIT_API_SECRET ?? 'secret';
const LK = process.env.LK_BIN ?? 'lk';
const EMAIL = process.env.E2E_EMAIL ?? 'e2e-host@test.local';
const PASSWORD = process.env.E2E_PASSWORD ?? 'TestPass123';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (m) => process.stderr.write(`[${new Date().toISOString().slice(11, 19)}] ${m}\n`);

/** Cumulative CPU seconds of a process and all its descendants (macOS/Linux ps). */
function cpuSeconds(rootPid) {
  const rows = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,time=']).toString().trim().split('\n').map((l) => l.trim().split(/\s+/));
  const kids = new Map();
  const time = new Map();
  for (const [pid, ppid, t] of rows) {
    (kids.get(ppid) ?? kids.set(ppid, []).get(ppid)).push(pid);
    const parts = t.split(/[:.-]/).map(Number);
    const [d, h, m, s, cs] = parts.length === 5 ? parts : parts.length === 4 ? [0, ...parts] : [0, 0, ...parts, 0];
    time.set(pid, d * 86400 + h * 3600 + m * 60 + s + (cs || 0) / 100);
  }
  let total = 0;
  const walk = (pid) => { total += time.get(pid) ?? 0; for (const k of kids.get(pid) ?? []) walk(k); };
  walk(String(rootPid));
  return total;
}

function browserPid(marker) {
  const rows = execFileSync('ps', ['-A', '-o', 'pid=,command=']).toString().split('\n');
  const main = rows.find((r) => r.includes(marker) && !r.includes('--type='));
  return main ? Number(main.trim().split(/\s+/)[0]) : null;
}

async function inbound(page) {
  return page.evaluate(async () => {
    const room = window.__cueMeetingRoom?.();
    let bytes = 0; let video = 0; let audio = 0; let publishers = 0;
    if (!room) return { bytes, video, audio, publishers };
    for (const p of room.remoteParticipants.values()) {
      if (p.trackPublications.size) publishers++;
      for (const t of p.trackPublications.values()) {
        if (!t.isSubscribed || !t.track?.receiver) continue;
        if (t.kind === 'video') video++; else audio++;
        const stats = await t.track.receiver.getStats();
        stats.forEach((s) => { if (s.type === 'inbound-rtp') bytes += s.bytesReceived ?? 0; });
      }
    }
    return { bytes, video, audio, publishers };
  });
}

async function enterMeeting(page) {
  await page.goto(`${BASE}/signin`);
  await page.getByPlaceholder('you@example.com').fill(EMAIL);
  await page.getByPlaceholder('Enter your password').fill(PASSWORD);
  await page.getByPlaceholder('Enter your password').press('Enter');
  await page.waitForURL((u) => !u.pathname.startsWith('/signin'), { timeout: 120_000 });
  await page.evaluate(() => localStorage.setItem('cue:e2e-hooks', '1'));
  await page.goto(`${BASE}/dashboard`);
  await page.getByRole('button', { name: /Start a meeting/ }).click();
  await page.waitForURL(/\/studio\//, { timeout: 60_000 });
  await page.getByRole('button', { name: /Enter studio|Join now/i }).first().click({ timeout: 120_000 });
  await page.getByTestId('meeting-gallery').waitFor({ timeout: 120_000 });
  return page.evaluate(() => window.__cueMeetingRoom?.()?.name);
}

async function main() {
  const marker = `cue-lm-${process.pid}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${marker}-`));
  const ctx = await chromium.launchPersistentContext(dir, {
    channel: 'chrome', headless: true, ignoreHTTPSErrors: true, viewport: { width: WIDTH, height: HEIGHT },
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--disable-audio-output'],
  });
  const page = ctx.pages()[0] ?? await ctx.newPage();
  const room = await enterMeeting(page);
  say(`in the meeting, room ${room}`);
  const bots = spawn(LK, ['perf', 'load-test', '--url', LK_URL, '--api-key', KEY, '--api-secret', SECRET, '--room', room,
    '--video-publishers', String(N), ...(process.env.AUDIO === '1' ? ['--audio-publishers', String(N), '--simulate-speakers'] : []),
    '--identity-prefix', 'bot', '--num-per-second', '10', '--duration', `${WINDOW + 90}s`], { stdio: 'ignore' });
  try {
    for (let i = 0; i < 90; i++) { const s = await inbound(page); if (i % 10 === 0) say(`publishers seen ${s.publishers}/${N}`); if (s.publishers >= N) break; await pause(1000); }
    if (MODE === 'all') {
      await page.evaluate(() => { const r = window.__cueMeetingRoom?.(); r?.remoteParticipants.forEach((p) => p.trackPublications.forEach((t) => { t.setSubscribed(true); if (t.kind === "video") { t.setEnabled(true); t.setVideoQuality(2); } })); });
    }
    await pause(8000);
    const pid = browserPid(dir);
    const lkPid = process.env.LIVEKIT_PID ? Number(process.env.LIVEKIT_PID) : null;
    const c0 = pid ? cpuSeconds(pid) : 0; const l0 = lkPid ? cpuSeconds(lkPid) : 0; const s0 = await inbound(page); const t0 = Date.now();
    await pause(WINDOW * 1000);
    const c1 = pid ? cpuSeconds(pid) : 0; const l1 = lkPid ? cpuSeconds(lkPid) : 0; const s1 = await inbound(page); const t1 = Date.now();
    const secs = (t1 - t0) / 1000;
    const out = {
      publishers: N, mode: MODE, viewport: `${WIDTH}x${HEIGHT}`, window: secs, seen: s1.publishers,
      browserCpuPct: Math.round(((c1 - c0) / secs) * 1000) / 10,
      livekitCpuPct: lkPid ? Math.round(((l1 - l0) / secs) * 1000) / 10 : null,
      inboundKbps: Math.round(((s1.bytes - s0.bytes) * 8) / secs / 1000),
      subscribedVideo: s1.video, subscribedAudio: s1.audio,
      perPage: await page.getByTestId('meeting-gallery').getAttribute('data-per-page'),
      loadAvg: os.loadavg().map((x) => Math.round(x * 10) / 10),
    };
    process.stdout.write(`${JSON.stringify(out)}\n`);
  } finally {
    bots.kill('SIGINT');
    await ctx.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// A run that hangs (a stuck page) is reported, not left running.
setTimeout(() => { say('timed out'); process.exit(2); }, (WINDOW + 240) * 1000).unref();
main().catch((e) => { process.stderr.write(`${e.stack}\n`); process.exit(1); });
