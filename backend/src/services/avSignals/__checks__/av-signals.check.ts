// Real-ffmpeg check for clip detection's sound and picture signals
// (services/avSignals, utils/avDetect, avMotion). Needs ffmpeg with libx264 on
// PATH; writes small generated files to a temp folder and removes them.
//
//   run (from backend/):  npx tsx src/services/avSignals/__checks__/av-signals.check.ts
//
// Plants each moment in generated media and asserts the detector fires there
// and nowhere else: a loud exclamation, laughter-like bursts and applause in
// calm speech; two people talking over each other (and laughing together) in
// otherwise turn-taking mics; a burst of movement in a gently noisy picture
// with a hard cut that must NOT count. Calm speech alone and a still picture
// must give nothing. Also: analysis runs well under real time, a file without
// sound or picture reads as none, and the whole take path (pickAvTracks +
// measureAv) finds the planted moments.

import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { analyseAudio, analyseVideo } from '../analyse';
import { measureAv, pickAvTracks, type AvTrackRow } from '../takeSignals';
import { detectAudioEvents } from '../../../utils/avDetect';
import { detectMotion } from '../../../utils/avMotion';
import type { AvEvent, AvKind } from '../../../utils/avEvents';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const RATE = 16000;
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

/** Voiced syllables at uneven lengths and gaps, like calm talk: a low hum with a few harmonics. */
function speak(buf: Float32Array, from: number, to: number, amp: number, seed: number): void {
  const r = rng(seed);
  let i = Math.round(from * RATE);
  const end = Math.round(to * RATE);
  while (i < end) {
    const len = Math.round((0.12 + r() * 0.25) * RATE);
    const f0 = 110 + r() * 70;
    const a = amp * (0.7 + r() * 0.6);
    for (let n = 0; n < len && i < end; n++, i++) {
      const t = n / RATE;
      const env = Math.sin((Math.PI * n) / len);
      const v = Math.sin(2 * Math.PI * f0 * t) + 0.5 * Math.sin(4 * Math.PI * f0 * t) + 0.25 * Math.sin(6 * Math.PI * f0 * t);
      buf[i] += a * env * v * 0.6 + a * 0.02 * (r() * 2 - 1);
    }
    i += Math.round((0.04 + r() * (r() < 0.15 ? 0.6 : 0.2)) * RATE);
  }
}

/** "Ha-ha-ha": breathy bursts five times a second with a voiced core, deep gaps between. */
function laugh(buf: Float32Array, from: number, seconds: number, amp: number, seed: number): void {
  const r = rng(seed);
  const period = 0.2;
  for (let k = 0; k * period < seconds; k++) {
    const start = Math.round((from + k * period) * RATE);
    const len = Math.round(0.11 * RATE);
    const f0 = 220 + r() * 40;
    for (let n = 0; n < len; n++) {
      const env = Math.sin((Math.PI * n) / len) ** 2;
      const noise = r() * 2 - 1;
      buf[start + n] += amp * env * (0.8 * noise + 0.4 * Math.sin((2 * Math.PI * f0 * n) / RATE));
    }
  }
}

/** Applause: many claps, dense enough to be a steady bright noise. */
function applause(buf: Float32Array, from: number, seconds: number, amp: number, seed: number): void {
  const r = rng(seed);
  const a = Math.round(from * RATE);
  const b = Math.round((from + seconds) * RATE);
  for (let i = a; i < b; i++) buf[i] += amp * 0.35 * (r() * 2 - 1);
  for (let c = 0; c < seconds * 60; c++) {
    const at = a + Math.floor(r() * (b - a - 400));
    for (let n = 0; n < 300; n++) buf[at + n] += amp * Math.exp(-n / 60) * (r() * 2 - 1);
  }
}

function roomTone(seconds: number, seed: number): Float32Array {
  const r = rng(seed);
  const buf = new Float32Array(Math.round(seconds * RATE));
  for (let i = 0; i < buf.length; i++) buf[i] = 0.0008 * (r() * 2 - 1);
  return buf;
}

function writeWav(file: string, buf: Float32Array): void {
  const data = Buffer.alloc(buf.length * 2);
  for (let i = 0; i < buf.length; i++) data.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(buf[i] * 32767))), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, data]));
}

function ffmpeg(args: string[]): void {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr}`);
}

const near = (e: AvEvent, at: number, tol = 1.5) => e.startSec - tol <= at && e.endSec + tol >= at;
const ofKind = (events: AvEvent[], kind: AvKind) => events.filter((e) => e.kind === kind);
const brief = (events: AvEvent[]) => events.map((e) => `${e.kind}@${e.startSec}-${e.endSec}:${e.strength}${e.people ? `x${e.people}` : ''}`);

async function soloChecks(dir: string, signal: AbortSignal): Promise<void> {
  const calm = roomTone(60, 1);
  speak(calm, 0.5, 59.5, 0.08, 2);
  const calmFile = path.join(dir, 'calm.wav');
  writeWav(calmFile, calm);

  const show = roomTone(60, 3);
  speak(show, 0.5, 14.5, 0.08, 4);
  speak(show, 14.6, 15.4, 0.4, 5); // the exclamation
  speak(show, 15.6, 29.5, 0.08, 6);
  laugh(show, 30, 1.6, 0.12, 7);
  speak(show, 32, 44.5, 0.08, 8);
  applause(show, 45, 3, 0.1, 9);
  speak(show, 48.5, 59.5, 0.08, 10);
  const showFile = path.join(dir, 'show.wav');
  writeWav(showFile, show);

  const t0 = Date.now();
  const calmAudio = await analyseAudio(calmFile, signal);
  const calmMs = Date.now() - t0;
  check(calmAudio !== null && calmAudio.loudness.length > 500, 'ebur128 momentary loudness read for every 100 ms', calmAudio?.loudness.length);
  check(calmMs < 30_000, 'a minute of sound is analysed in well under real time', calmMs);
  const calmEvents = calmAudio ? detectAudioEvents([calmAudio]) : [];
  check(calmEvents.length === 0, 'calm speech alone gives no moments', brief(calmEvents));

  const showAudio = await analyseAudio(showFile, signal);
  const events = showAudio ? detectAudioEvents([showAudio]) : [];
  process.stdout.write(`  solo take: ${brief(events).join(' ')}\n`);
  const loud = ofKind(events, 'loud');
  check(loud.length === 1 && near(loud[0], 15), 'the loud exclamation is found at 15 s, once', brief(loud));
  const laughs = ofKind(events, 'laughter');
  check(laughs.length === 1 && near(laughs[0], 30.8), 'the laughter is found at 30-31.6 s, once', brief(laughs));
  const claps = ofKind(events, 'applause');
  check(claps.length === 1 && near(claps[0], 46.5), 'the applause is found at 45-48 s, once', brief(claps));
  check(!events.some((e) => e.kind === 'laughter' && near(e, 46.5, 0)), 'applause is not taken for laughter');
  check(events.every((e) => e.strength > 0 && e.strength <= 1), 'strengths are within 0..1');
}

async function pairChecks(dir: string, signal: AbortSignal): Promise<{ a: string; b: string }> {
  const a = roomTone(60, 11);
  const b = roomTone(60, 12);
  for (let t = 0; t < 34; t += 8) { speak(a, t + 0.3, t + 3.8, 0.08, 20 + t); speak(b, t + 4.3, t + 7.8, 0.08, 40 + t); }
  for (let k = 0; k < 6; k++) { // 36-42 s: both at once, getting a little louder
    const amp = 0.08 * (1 + k * 0.1);
    speak(a, 36 + k, 37 + k, amp, 60 + k); speak(b, 36.1 + k, 37 + k, amp, 70 + k);
  }
  speak(a, 43, 47.8, 0.08, 80); speak(b, 50.5, 54, 0.08, 81);
  laugh(a, 48, 1.6, 0.12, 82); laugh(b, 48.1, 1.6, 0.12, 83);
  speak(a, 54.5, 59.5, 0.08, 84);
  const fa = path.join(dir, 'a.wav');
  const fb = path.join(dir, 'b.wav');
  writeWav(fa, a); writeWav(fb, b);
  const ta = await analyseAudio(fa, signal, 'A');
  const tb = await analyseAudio(fb, signal, 'B');
  const events = ta && tb ? detectAudioEvents([ta, tb]) : [];
  process.stdout.write(`  two people: ${brief(events).join(' ')}\n`);
  const lively = ofKind(events, 'lively');
  check(lively.length === 1 && near(lively[0], 39, 2), 'talking over each other is found at 36-42 s, once', brief(lively));
  check(lively.every((e) => e.startSec >= 30), 'turn-taking talk is not called lively', brief(lively));
  const laughs = ofKind(events, 'laughter');
  check(laughs.length === 1 && laughs[0].people === 2 && near(laughs[0], 48.8), 'laughing together is one moment of two people', brief(laughs));
  check(ofKind(events, 'loud').length === 0, 'no loud moment in an even conversation', brief(ofKind(events, 'loud')));
  return { a: fa, b: fb };
}

async function pictureChecks(dir: string, signal: AbortSignal): Promise<{ still: string; moving: string }> {
  const still = path.join(dir, 'still.mp4');
  ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x808080:s=320x180:r=30:d=20', '-vf', 'noise=alls=4:allf=t', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', still]);
  const moving = path.join(dir, 'moving.mp4');
  // A gently noisy grey picture; a hard cut to a lighter one at 5 s (must not count); a box
  // swinging across the frame 12-14 s (must count).
  ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x606060:s=320x180:r=30:d=20', '-f', 'lavfi', '-i', 'color=c=0xF0F0F0:s=60x60:r=30:d=20',
    '-filter_complex', "[0:v]noise=alls=4:allf=t,drawbox=x=0:y=0:w=320:h=180:color=0xA0A0A0:t=fill:enable='gte(t,5)'[bg];"
      + "[bg][1:v]overlay=x='if(between(t,12,14),130+120*sin(t*9),-100)':y=60[v]",
    '-map', '[v]', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', moving]);

  const t0 = Date.now();
  const stillMotion = await analyseVideo(still, signal);
  const ms = Date.now() - t0;
  check(stillMotion !== null && stillMotion.length >= 95, 'a 20 s picture is sampled 5 times a second', stillMotion?.length);
  check(ms < 10_000, '20 s of picture is analysed in well under real time', ms);
  const stillEvents = stillMotion ? detectMotion(stillMotion, 'gesture') : [];
  check(stillEvents.length === 0, 'a still picture gives no movement', brief(stillEvents));

  const motion = await analyseVideo(moving, signal);
  const events = motion ? detectMotion(motion, 'motion') : [];
  process.stdout.write(`  picture: ${brief(events).join(' ')}\n`);
  check(events.length === 1 && near(events[0], 13, 1), 'the movement at 12-14 s is found, once', brief(events));
  check(!events.some((e) => near(e, 5, 0.3)), 'the hard cut at 5 s is not movement', brief(events));
  check(await analyseAudio(moving, signal) === null, 'a file without sound reads as no sound');
  check(await analyseVideo(path.join(dir, 'calm.wav'), signal) === null, 'a file without picture reads as no picture');
  return { still, moving };
}

async function takeChecks(files: { a: string; b: string; still: string; moving: string }, signal: AbortSignal): Promise<void> {
  const tracks: AvTrackRow[] = [
    { _id: 't1', participantId: 'p1', type: 'audio', sourceType: 'mic', s3Key: files.a },
    { _id: 't2', participantId: 'p1', type: 'video', sourceType: 'camera', s3Key: files.still, hasAudio: false },
    { _id: 't3', participantId: 'p2', type: 'video', sourceType: 'camera', s3Key: files.b },
    { _id: 't4', type: 'video', sourceType: 'program', s3Key: files.moving },
  ];
  const pick = pickAvTracks(tracks);
  check(pick.audio.map((x) => x.track._id).join() === 't1,t3', 'each person is heard from their own mic, else their camera', pick.audio.map((x) => x.track._id));
  check(pick.video.every((v) => v.kind === 'gesture') && pick.video.length === 2, 'each person is watched on their own camera', pick.video);
  const mixOnly = pickAvTracks([{ _id: 'm', type: 'video', sourceType: 'program', s3Key: files.moving }]);
  check(mixOnly.audio.length === 1 && mixOnly.video[0]?.kind === 'motion', 'a take without per-person files is read from its mix');

  const { events, failed } = await measureAv(pick, signal, async (k) => k);
  check(failed === 0, 'every picked file was read', failed);
  check(ofKind(events, 'lively').some((e) => near(e, 39, 2)) && ofKind(events, 'laughter').some((e) => near(e, 48.8)), 'the take path finds the planted moments', brief(events));
  check(ofKind(events, 'gesture').length === 0, 'still cameras give no gestures', brief(events));
  const broken = await measureAv({ audio: [{ track: { _id: 'x', type: 'audio', s3Key: '/nope/missing.wav' } }], video: [] }, signal, async (k) => k);
  check(broken.failed === 1 && broken.events.length === 0, 'an unreadable file is counted, not thrown');
}

async function main(): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-av-'));
  const signal = AbortSignal.timeout(120_000);
  try {
    await soloChecks(dir, signal);
    const pair = await pairChecks(dir, signal);
    const pictures = await pictureChecks(dir, signal);
    await takeChecks({ ...pair, ...pictures }, signal);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  process.stdout.write(`av-signals: ${pass} passed, ${fail} failed\n`);
  // Storage and queue modules imported on the way keep handles open: leave explicitly.
  process.exit(fail ? 1 : 0);
}

main().catch((error: unknown) => { process.stdout.write(`av-signals: crashed ${(error as Error).stack ?? String(error)}\n`); process.exit(1); });
