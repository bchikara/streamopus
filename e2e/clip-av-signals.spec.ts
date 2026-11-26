import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { E2E, mongo, signIn } from './support/helpers';

/**
 * Clip detection listens and looks (backend services/avSignals): a take whose
 * sound has a loud exclamation and a burst of laughter in otherwise calm talk
 * gets moments that say so, and the Library's Moments list shows those
 * reasons on the moment.
 *
 * The take is a 40 second file made here: a still grey picture and generated
 * sound (calm voiced syllables, a loud exclamation at 10 s, "ha-ha-ha" at
 * 24-25.6 s). It is added through the Library; its transcript is written
 * straight to the database (no transcription service needed) and detection
 * is started with POST /api/clips/detect. Everything is removed at the end.
 */

const SHOW = 'E2E clip signals show';
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-av-'));
const WAV = path.join(DIR, 'sound.wav');
const FILE = path.join(DIR, 'take.mp4');
const RATE = 16000;
const LAUGH_AT = 24;

const user = () => `db.users.findOne({email:"${E2E.email}"})._id`;
const showId = () => mongo(`const p=db.projects.findOne({userId:${user()},name:"${SHOW}"}); print(p?p._id.toString():"")`);

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

function speak(buf: Float32Array, from: number, to: number, amp: number, r: () => number): void {
  for (let i = Math.round(from * RATE), end = Math.round(to * RATE); i < end;) {
    const len = Math.round((0.12 + r() * 0.25) * RATE);
    const f0 = 110 + r() * 70;
    const a = amp * (0.7 + r() * 0.6);
    for (let n = 0; n < len && i < end; n++, i++) {
      const t = n / RATE;
      buf[i] += a * Math.sin((Math.PI * n) / len) * 0.6 * (Math.sin(2 * Math.PI * f0 * t) + 0.5 * Math.sin(4 * Math.PI * f0 * t));
    }
    i += Math.round((0.04 + r() * 0.2) * RATE);
  }
}

function laugh(buf: Float32Array, from: number, seconds: number, r: () => number): void {
  for (let k = 0; k * 0.2 < seconds; k++) {
    const start = Math.round((from + k * 0.2) * RATE);
    const len = Math.round(0.11 * RATE);
    for (let n = 0; n < len; n++) buf[start + n] += 0.12 * Math.sin((Math.PI * n) / len) ** 2 * (0.8 * (r() * 2 - 1) + 0.4 * Math.sin((2 * Math.PI * 230 * n) / RATE));
  }
}

function makeTake(): void {
  const r = rng(7);
  const buf = new Float32Array(40 * RATE);
  for (let i = 0; i < buf.length; i++) buf[i] = 0.0008 * (r() * 2 - 1);
  speak(buf, 0.5, 9.5, 0.08, r);
  speak(buf, 9.6, 10.4, 0.4, r);
  speak(buf, 10.6, LAUGH_AT - 0.5, 0.08, r);
  laugh(buf, LAUGH_AT, 1.6, r);
  speak(buf, LAUGH_AT + 2, 39.5, 0.08, r);
  const data = Buffer.alloc(buf.length * 2);
  for (let i = 0; i < buf.length; i++) data.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(buf[i] * 32767))), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40);
  fs.writeFileSync(WAV, Buffer.concat([h, data]));
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x808080:s=640x360:r=30:d=40', '-i', WAV,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', FILE]);
}

async function api(page: Page, method: string, url: string, body?: unknown) {
  return page.evaluate(async ({ method, url, body }) => {
    const r = await fetch(`${location.protocol}//${location.hostname}:8000${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return r.json();
  }, { method, url, body });
}

async function cleanUp(page: Page) {
  for (let id = showId(), guard = 0; id && guard < 5; id = showId(), guard++) {
    const recs = mongo(`print(db.recordings.find({projectId:ObjectId("${id}")}).toArray().map(r=>'ObjectId("'+r._id+'")').join(","))`);
    await api(page, 'DELETE', `/api/projects/${id}`);
    if (recs) mongo(`db.clips.deleteMany({recordingId:{$in:[${recs}]}}); db.transcripts.deleteMany({recordingId:{$in:[${recs}]}}); db.takeavsignals.deleteMany({recordingId:{$in:[${recs}]}})`);
  }
}

/** Adds the take through the Library and writes a transcript of even words over it (none during the laugh). */
async function seed(page: Page): Promise<string> {
  makeTake();
  await page.getByRole('button', { name: 'Add recordings' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add recordings' });
  await sheet.getByRole('combobox').first().selectOption('__new__');
  await sheet.getByLabel('Name of the new show').fill(SHOW);
  await sheet.locator('input[type=file]').setInputFiles(FILE);
  await sheet.getByRole('button', { name: /Add 1 file/ }).click();
  await sheet.getByRole('button', { name: 'Done' }).click({ timeout: 60_000 });

  const recId = mongo(`print(db.recordings.findOne({projectId:ObjectId("${showId()}")})._id.toString())`);
  await expect.poll(() => mongo(`print(db.tracks.countDocuments({recordingId:ObjectId("${recId}"),type:"video",status:"ready"}))`), { timeout: 90_000 }).toBe('1');
  const words: string[] = [];
  for (let t = 0.5; t < 39.4; t += 0.4) {
    if (t > LAUGH_AT - 0.3 && t < LAUGH_AT + 1.9) continue;
    words.push(`{start:${t.toFixed(2)},end:${(t + 0.35).toFixed(2)},text:"${t > 9.5 && t < 10.5 ? 'wow!' : 'word'}",confidence:0.95}`);
  }
  mongo(`const r=ObjectId("${recId}"); db.transcripts.deleteMany({recordingId:r}); db.clips.deleteMany({recordingId:r}); db.takeavsignals.deleteMany({recordingId:r});
    db.transcripts.insertOne({recordingId:r,language:"en",duration:40,translations:[],generatedAt:new Date(),fullText:"",words:[${words.join(',')}]})`);
  return recId;
}

const reasonsOf = (recId: string) => JSON.parse(mongo(`print(JSON.stringify(db.clips.find({recordingId:ObjectId("${recId}")}).toArray().map(c=>({s:c.startSec,e:c.endSec,reasons:c.reasons||[],av:(c.signals||{}).av||null}))))`)) as Array<{ s: number; e: number; reasons: string[]; av: Record<string, number> | null }>;

test('moments carry the laughter and loud moment heard in the take, and the Library shows why', async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page);
  await page.goto('/dashboard/library');
  await cleanUp(page);
  try {
    const recId = await seed(page);
    const started = await api(page, 'POST', '/api/clips/detect', { recordingId: recId });
    expect(started.success).toBe(true);
    await expect.poll(() => reasonsOf(recId).length, { timeout: 120_000 }).toBeGreaterThan(0);

    const clips = reasonsOf(recId);
    const withLaugh = clips.filter((c) => c.reasons.includes('laughter'));
    expect(withLaugh.length).toBeGreaterThan(0);
    for (const c of withLaugh) expect(c.s - 0.5 <= LAUGH_AT + 0.8 && c.e + 1.5 >= LAUGH_AT + 0.8).toBe(true);
    expect(clips.some((c) => c.reasons.includes('loud moment') && c.s <= 10.5 && c.e >= 9.5)).toBe(true);
    // The still picture moved nowhere.
    expect(clips.every((c) => !c.reasons.includes('lots of movement') && !c.reasons.includes('animated speaker'))).toBe(true);
    // Measured once and kept for the take.
    expect(mongo(`print(db.takeavsignals.countDocuments({recordingId:ObjectId("${recId}")}))`)).toBe('1');

    await page.goto(`/dashboard/library/rec-${recId}`);
    await page.getByRole('tab', { name: /Moments/ }).click();
    const pills = page.getByTestId('moment-reasons');
    await expect(pills.filter({ hasText: 'laughter' }).first()).toBeVisible();
    await expect(pills.filter({ hasText: 'loud moment' }).first()).toBeVisible();
  } finally {
    await cleanUp(page);
    fs.rmSync(DIR, { recursive: true, force: true });
  }
});
