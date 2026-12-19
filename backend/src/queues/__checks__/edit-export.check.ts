/**
 * End-to-end check for the editor's exports.
 *
 *   run:  npx tsx src/queues/__checks__/edit-export.check.ts
 *   needs: the dev API running on https://localhost:8000 with this code (its
 *          worker does the rendering), the dev database (MONGODB_URI), Redis,
 *          ffmpeg and the R2 credentials in .env. It works inside the e2e
 *          test account (e2e-host@test.local) on a throwaway show and take it
 *          builds from generated files, and deletes everything it wrote
 *          (Mongo, R2, temp files) at the end, pass or fail.
 *
 * The take: Ann (H.264 MP4 with her sound inside), Bo (VP8 WebM picture and a
 * separate Opus sound file) and Cy (a WAV, no picture). Each picture is one
 * flat colour that flashes white on every whole second, and each sound is
 * its own noise, so the check can tell who is where on the canvas, which
 * source moment every frame and sample came from, and who is heard.
 *
 * Covers: who may use the endpoints, a video export with cuts, a reorder, a
 * layout change inside a clip, a hidden and a muted person (codecs, size,
 * frame count, picture and sound in step at every cut, loudness, layout
 * rectangles, the saved copy of the edit), audio exports, separate tracks,
 * the same export asked twice, the per-person limit, a missing file, cancel
 * mid-render, an export whose worker died, and deletion of the stored files.
 *
 * A video export of a Free account (the e2e host) ends with the 2 s "Made with
 * Cue" card (services/export/endCard.ts, badgeFor): its frames are counted on
 * top of the edit's. Deleting an edit moves it to the Trash with its exports
 * (files kept, so it can be restored); "Delete forever" removes the rows and
 * every stored file, the exports' and the edit's covers included.
 */
import dotenv from 'dotenv';
// The running API's database, named in the shell for this run: backend/.env's MONGODB_URI is the shared dev database.
const RUN_MONGO = process.env.MONGODB_URI ?? '';
dotenv.config();
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
import { execFileSync, spawnSync } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

// Never a default: https://localhost:8000 is the owner's dev API. Refused unless this run names its own.
const API = process.env.CHECK_API ?? '';
if (!API) {
  process.stdout.write('FAIL CHECK_API is not set. This check talks to a running API and never falls back to https://localhost:8000 (the shared dev server). Set CHECK_API=https://localhost:<your API port>.\n');
  process.exit(1);
}
if (!RUN_MONGO) {
  process.stdout.write('FAIL MONGODB_URI is not set in the environment. This check writes to the running API\'s database and never takes the one in backend/.env (the shared dev database). Set MONGODB_URI to your stack\'s.\n');
  process.exit(1);
}
const HOST_EMAIL = 'e2e-host@test.local';
const SR = 48000;
const FPS = 30;
const TAKE_SEC = 40;

let pass = 0;
let fail = 0;
function ok(name: string, cond: boolean, detail?: unknown): void {
  if (cond) { pass++; process.stdout.write(`  PASS ${name}\n`); }
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { maxBuffer: 256 * 1024 * 1024 });
const sleep = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });

interface Json { [key: string]: unknown }
interface ExportView { id: string; status: string; progress: number; durationSec?: number; skipped?: string[]; error?: string; files?: Array<{ name: string; sizeBytes: number; personId?: string }>; loudness?: { integrated: number; truePeak: number } }

/**
 * fetch, sent again once when the connection was reset before any answer. The frame checks
 * block the event loop for seconds with ffmpeg; meanwhile the API closes the idle keep-alive
 * connection (Node's 5 s), and the next request goes out on that closed socket: read
 * ECONNRESET, "fetch failed". The server never read that request, so sending it again is safe.
 */
const RESET = new Set(['ECONNRESET', 'EPIPE', 'UND_ERR_SOCKET']);
async function fetchOnce(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (err) {
    const code = (err as { cause?: { code?: string } }).cause?.code;
    if (!code || !RESET.has(code)) throw err;
    return fetch(url, init);
  }
}

async function http(method: string, url: string, token?: string, body?: unknown) {
  const res = await fetchOnce(`${API}${url}`, {
    method, redirect: 'manual',
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json: Json = {};
  try { json = JSON.parse(text) as Json; } catch { /* not JSON */ }
  return { status: res.status, json, headers: res.headers };
}

/** Polls an export until it ends. Returns it with every progress value seen. */
async function follow(id: string, token: string, ms = 180_000): Promise<{ view: ExportView; seen: number[]; statuses: string[] }> {
  const seen: number[] = [];
  const statuses: string[] = [];
  const end = Date.now() + ms;
  for (;;) {
    const view = (await http('GET', `/api/exports/${id}`, token)).json.export as ExportView;
    if (view) { seen.push(view.progress); if (statuses[statuses.length - 1] !== view.status) statuses.push(view.status); }
    if (!view || ['ready', 'error', 'cancelled'].includes(view.status) || Date.now() > end) return { view, seen, statuses };
    await sleep(250);
  }
}

// ── generated files ─────────────────────────────────────────────────────────

const flash = "drawbox=x=0:y=0:w=iw:h=ih:color=white:t=fill:enable='lt(mod(t\\,1)\\,0.03)'";
const noise = (seed: number, color: string) => `anoisesrc=color=${color}:seed=${seed}:sample_rate=${SR}:duration=${TAKE_SEC}:amplitude=0.25`;

function fixtures(dir: string) {
  const ann = path.join(dir, 'ann.mp4');
  ff(['-f', 'lavfi', '-i', `color=c=0xC03030:s=1280x720:r=30:d=${TAKE_SEC},${flash}`, '-f', 'lavfi', '-i', noise(11, 'pink'),
    '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-g', '60', '-c:a', 'aac', '-b:a', '128k', ann]);
  const boVideo = path.join(dir, 'bo.webm');
  ff(['-f', 'lavfi', '-i', `color=c=0x3030C0:s=640x480:r=30:d=${TAKE_SEC},${flash}`, '-c:v', 'libvpx', '-b:v', '300k', '-deadline', 'realtime', '-cpu-used', '8', '-g', '90', boVideo]);
  const boSound = path.join(dir, 'bo-mic.webm');
  ff(['-f', 'lavfi', '-i', noise(22, 'white'), '-c:a', 'libopus', '-b:a', '96k', boSound]);
  const cy = path.join(dir, 'cy.wav');
  ff(['-f', 'lavfi', '-i', noise(33, 'white'), '-c:a', 'pcm_s16le', cy]);
  return { ann, boVideo, boSound, cy };
}

// ── measuring ───────────────────────────────────────────────────────────────

/**
 * A stretch of a file's sound, counted in samples from the first one decoded
 * (what a player calls time zero) and never by timestamp: ffmpeg's timestamps
 * put Opus 7 ms late, because they count the samples a decoder throws away at
 * the start.
 */
function pcm(file: string, from: number, seconds: number): Float32Array {
  const start = Math.round(Math.max(0, from) * SR);
  const raw = ff(['-i', file, '-vn', '-map', '0:a:0', '-af', `aresample=${SR},atrim=start_sample=${start}:end_sample=${start + Math.round(seconds * SR)}`, '-ac', '1', '-f', 'f32le', '-']);
  return new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.byteLength / 4));
}

/** How far the output's sound at `outAt` is from the source's sound at `srcAt` (ms, + = late), and how alike the two are (0..1). */
function soundLag(out: string, src: string, outAt: number, srcAt: number): { ms: number; alike: number } {
  const search = Math.round(0.03 * SR);
  const a = pcm(out, outAt, 0.4);
  const b = pcm(src, srcAt - search / SR, 0.4 + (2 * search) / SR);
  let best = { k: 0, v: 0 };
  let ea = 0;
  for (let i = 0; i < a.length; i++) ea += a[i] * a[i];
  for (let k = 0; k + a.length <= b.length; k++) {
    let dot = 0;
    for (let i = 0; i < a.length; i += 2) dot += a[i] * b[k + i];
    if (Math.abs(dot) > Math.abs(best.v)) best = { k, v: dot };
  }
  let eb = 0;
  for (let i = 0; i < a.length; i++) eb += b[best.k + i] * b[best.k + i];
  return { ms: ((best.k - search) / SR) * 1000, alike: Math.abs(best.v * 2) / (Math.sqrt(ea * eb) + 1e-12) };
}

/** Mean colour of a small square of every frame from `fromFrame`, `frames` long. */
function colours(file: string, x: number, y: number, fromFrame: number, frames: number): Array<[number, number, number]> {
  const raw = ff(['-i', file, '-vf', `trim=start_frame=${fromFrame}:end_frame=${fromFrame + frames},setpts=PTS-STARTPTS,crop=8:8:${x}:${y},scale=1:1:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  const out: Array<[number, number, number]> = [];
  for (let i = 0; i + 2 < raw.length; i += 3) out.push([raw[i], raw[i + 1], raw[i + 2]]);
  return out;
}
const near = (c: [number, number, number], want: [number, number, number], tol = 40) => c.every((v, i) => Math.abs(v - want[i]) <= tol);
const RED: [number, number, number] = [0xC0, 0x30, 0x30];
const BLUE: [number, number, number] = [0x30, 0x30, 0xC0];
const BG: [number, number, number] = [0x12, 0x13, 0x16];
const TILE: [number, number, number] = [0x2B, 0x2E, 0x33];
const WHITE: [number, number, number] = [255, 255, 255];

interface Probe { format: { duration: string }; streams: Array<{ codec_type: string; codec_name: string; width?: number; height?: number; r_frame_rate?: string; nb_frames?: string; duration?: string }> }
function probe(file: string): Probe {
  return JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height,r_frame_rate,nb_frames,duration', '-of', 'json', file]).toString()) as Probe;
}
/** Integrated loudness (LUFS) and true peak (dBTP) of a file, measured with ffmpeg's EBU R128 meter. */
function loudnessOf(file: string): { i: number; tp: number } {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-map', '0:a:0', '-af', 'ebur128=peak=true', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const summary = r.stderr.slice(r.stderr.lastIndexOf('Summary:'));
  return { i: Number(/I:\s+(-?[\d.]+) LUFS/.exec(summary)?.[1]), tp: Number(/Peak:\s+(-?[\d.]+) dBFS/.exec(summary)?.[1]) };
}

async function saveTo(url: string, file: string): Promise<Headers> {
  const res = await fetchOnce(url);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  return res.headers;
}

// ── the check ───────────────────────────────────────────────────────────────

interface World {
  token: string; stranger: string; host: mongoose.Types.ObjectId; work: string; files: ReturnType<typeof fixtures>;
  ann: string; bo: string; cy: string; recordingId: string; brokenRecordingId: string;
}
interface Cut { startFrame: number; frames: number; srcStart: number }

const CLIPS = [{ start: 3.2, end: 8.7 }, { start: 20.05, end: 26.5 }, { start: 11.5, end: 14.25 }, { start: 30, end: 36.4 }];
/** The frame-grid cuts the planner makes of CLIPS (same rule as services/export/planTimeline.ts). */
function cutsOf(clips: Array<{ start: number; end: number }>): Cut[] {
  let edited = 0;
  return clips.map((c) => {
    const startFrame = Math.round(edited * FPS);
    edited += c.end - c.start;
    return { startFrame, frames: Math.round(edited * FPS) - startFrame, srcStart: c.start };
  });
}

async function access(w: World, editId: string): Promise<void> {
  process.stdout.write('\n1. who may use the endpoints, and what they refuse\n');
  const url = `/api/edits/${editId}/exports`;
  ok('signed out: 401', (await http('POST', url, undefined, { kind: 'video' })).status === 401);
  ok('someone else\'s edit: 404 to start and to list', (await http('POST', url, w.stranger, { kind: 'video' })).status === 404 && (await http('GET', url, w.stranger)).status === 404);
  ok('no kind: 400 in plain words', (await http('POST', url, w.token, {})).json.message === 'Choose what to export: video, audio or separate tracks.');
  ok('unknown resolution or audio format: 400', (await http('POST', url, w.token, { kind: 'video', resolution: '8k' })).status === 400 && (await http('POST', url, w.token, { kind: 'audio', audioFormat: 'ogg' })).status === 400);
  const fourK = await http('POST', url, w.token, { kind: 'video', resolution: '4k' });
  // Every picture the edit places counts (services/export/fourK.ts); Bo is not hidden yet here, so his 480p camera limits it.
  ok('4K is refused, naming the picture that limits it (409)', fourK.status === 409 && fourK.json.message === "4K needs every picture at 1440p or sharper. Bo's camera is 480p, so 720p is the sharpest this edit can be.", fourK.json);
  ok('an unknown export id: 404', (await http('GET', '/api/exports/000000000000000000000000', w.token)).status === 404 && (await http('GET', '/api/exports/nope', w.token)).status === 404);
}

async function videoExport(w: World, editId: string, rev: number): Promise<string> {
  process.stdout.write('\n2. video: 4 clips (one moved), a layout change inside a clip, Bo hidden, Cy muted, loudness -16\n');
  const doc = {
    format: 'landscape', clips: CLIPS,
    layouts: [{ at: 0, kind: 'grid' }, { at: 23, kind: 'speaker', focus: w.ann }, { at: 31, kind: 'solo', focus: w.ann }],
    people: { [w.bo]: { hidden: true }, [w.cy]: { muted: true } },
    captions: { on: true }, overlays: [{ start: 1, end: 3, layer: { type: 'color' } }], audio: { loudness: '-16' },
  };
  const saved = await http('PUT', `/api/edits/${editId}`, w.token, { doc, rev });
  ok('the edit saved', saved.status === 200, saved.json);
  const first = await http('POST', `/api/edits/${editId}/exports`, w.token, { kind: 'video', resolution: '720p' });
  const view = first.json.export as ExportView;
  ok('started: 202, queued, progress 0', first.status === 202 && view.status === 'queued' && view.progress === 0, first.json);
  const again = await http('POST', `/api/edits/${editId}/exports`, w.token, { kind: 'video', resolution: '720p' });
  ok('the same export asked again returns the running one', again.status === 200 && (again.json.export as ExportView).id === view.id && again.json.alreadyRunning === true, again.json);
  // Saved after the export started: the export must still render the edit as it was.
  const later = await http('PUT', `/api/edits/${editId}`, w.token, { doc: { ...doc, clips: [{ start: 0, end: 2 }] }, rev: saved.json.rev });
  ok('the edit can be saved while it exports', later.status === 200);
  ok('not ready yet: the download says so (409)', (await http('GET', `/api/exports/${view.id}/download`, w.token)).status === 409);
  const done = await follow(view.id, w.token);
  ok('it finished: ready', done.view.status === 'ready', done.view);
  ok('progress only went up, ended at 1', done.seen.every((p, i) => p >= 0 && p <= 1 && (i === 0 || p >= done.seen[i - 1])) && done.view.progress === 1, done.seen.slice(-8));
  ok('leaves nothing out: the overlay is under a cut and the take has no transcript to caption', !done.view.skipped?.length, done.view.skipped);
  const cuts = cutsOf(CLIPS);
  const frames = cuts.reduce((sum, c) => sum + c.frames, 0);
  const { badgeFor } = await import('../../services/growth/profile');
  const { endCardFrames } = await import('../../services/export/endCard');
  const card = (await badgeFor(w.host)).show ? endCardFrames(FPS) : 0;
  ok(`it is the edit as it was when asked for (not the later save)${card ? ', plus the Made with Cue card' : ''}`, Math.abs((done.view.durationSec ?? 0) - (frames + card) / FPS) < 0.05, { durationSec: done.view.durationSec, frames, card });
  ok('a stranger cannot see, download, cancel or delete it', (await Promise.all([
    http('GET', `/api/exports/${view.id}`, w.stranger), http('GET', `/api/exports/${view.id}/download`, w.stranger),
    http('POST', `/api/exports/${view.id}/cancel`, w.stranger), http('DELETE', `/api/exports/${view.id}`, w.stranger),
  ])).every((r) => r.status === 404));

  const dl = await http('GET', `/api/exports/${view.id}/download`, w.token);
  const file = (dl.json.files as Array<{ name: string; url: string; sizeBytes: number }>)[0];
  const out = path.join(w.work, 'video.mp4');
  const headers = await saveTo(file.url, out);
  ok('download: one link, named after the edit', file.name === 'Export check.mp4' && headers.get('content-disposition') === 'attachment; filename="Export check.mp4"' && fs.statSync(out).size === file.sizeBytes, { name: file.name, cd: headers.get('content-disposition') });
  ok('download with redirect=1 answers 302 to storage', (await http('GET', `/api/exports/${view.id}/download?redirect=1`, w.token)).status === 302);
  checkVideoFile(w, out, cuts, frames + card, done.view);
  return view.id;
}

function checkVideoFile(w: World, out: string, cuts: Cut[], frames: number, view: ExportView): void {
  const p = probe(out);
  const v = p.streams.find((s) => s.codec_type === 'video');
  const a = p.streams.find((s) => s.codec_type === 'audio');
  ok('H.264 + AAC, 1280x720, 30 fps', v?.codec_name === 'h264' && a?.codec_name === 'aac' && v.width === 1280 && v.height === 720 && v.r_frame_rate === '30/1', p.streams);
  ok(`exactly ${frames} frames; picture, sound and file within a frame of ${(frames / FPS).toFixed(3)}s`,
    Number(v?.nb_frames) === frames && [v?.duration, a?.duration, p.format.duration].every((d) => Math.abs(Number(d) - frames / FPS) <= 1 / FPS), [v?.nb_frames, v?.duration, a?.duration, p.format.duration]);
  const loud = loudnessOf(out);
  ok('loudness within 1 LU of -16 LUFS, true peak at or under -1 dBTP', Math.abs(loud.i + 16) <= 1 && loud.tp <= -1, loud);
  ok('the export reports the loudness it measured', Math.abs((view.loudness?.integrated ?? 0) - loud.i) <= 0.3, view.loudness);

  // Sound: Ann and Bo (hidden people are still heard) at the mapped source time on both sides of every cut; Cy is muted.
  let worst = 0;
  let weakest = 1;
  for (const c of cuts) for (const off of [0.05, c.frames / FPS - 0.5]) for (const src of [w.files.ann, w.files.boSound]) {
    const lag = soundLag(out, src, c.startFrame / FPS + off, c.srcStart + off);
    worst = Math.max(worst, Math.abs(lag.ms));
    weakest = Math.min(weakest, lag.alike);
  }
  ok('sound: every cut plays the right moment of Ann and of Bo, within 1 ms', worst <= 1 && weakest > 0.25, { worstMs: worst, weakest });
  ok('Cy is muted: her sound is not in the mix', soundLag(out, w.files.cy, 1, CLIPS[0].start + 1).alike < 0.1);

  // Picture: Ann's tile flashes white exactly on the frames that show a whole source second.
  let worstFrames = 0;
  let flashes = 0;
  const detail: unknown[] = [];
  for (const c of cuts) {
    const seen = colours(out, 100, 300, c.startFrame, c.frames).map((px, i) => (near(px, WHITE) ? i : -1)).filter((i) => i >= 0);
    for (let s = Math.ceil(c.srcStart); (s - c.srcStart) * FPS <= c.frames - 1; s++) {
      const want = (s - c.srcStart) * FPS;
      worstFrames = Math.max(worstFrames, Math.min(...seen.map((i) => Math.abs(i - want)), 99));
      flashes++;
    }
    detail.push({ from: c.srcStart, frames: c.frames, seen });
  }
  ok(`picture: all ${flashes} flashes are on their frame (within one), start to last cut`, flashes > 15 && worstFrames <= 1, { worstFrames, detail });

  // Layout rectangles (pixels at 720p, from the preview's maths): grid with Ann and Cy, speaker, then solo.
  const at = (frame: number, x: number, y: number) => colours(out, x, y, frame, 1)[0];
  const grid = cuts[0].startFrame + 10;
  ok('grid: Ann left, Cy (no picture) a plain tile right, Bo absent, background between', near(at(grid, 300, 400), RED) && near(at(grid, 940, 400), TILE, 12) && near(at(grid, 2, 2), BG, 12) && near(at(grid, 636, 400), BG, 12), [at(grid, 300, 400), at(grid, 940, 400), at(grid, 636, 400)]);
  const speaker = cuts[1].startFrame + Math.round((23 - CLIPS[1].start) * FPS) + 10;
  ok('before the layout change the grid is still showing', near(at(speaker - 20, 800, 360), TILE, 12), at(speaker - 20, 800, 360));
  ok('speaker from the change: Ann large on the left, Cy small on the right', near(at(speaker, 400, 360), RED) && near(at(speaker, 800, 360), RED) && near(at(speaker, 1090, 360), TILE, 12) && near(at(speaker, 1090, 60), BG, 12), [at(speaker, 800, 360), at(speaker, 1090, 360), at(speaker, 1090, 60)]);
  const solo = cuts[3].startFrame + Math.round((31 - CLIPS[3].start) * FPS) + 10;
  // One picture on screen fills the whole canvas, edge to edge (lib/edit/layout.ts seatRects, since b1ea32399).
  ok('solo: Ann fills the whole canvas, corners included', near(at(solo, 40, 40), RED) && near(at(solo, 1230, 680), RED) && near(at(solo, 2, 2), RED) && near(at(solo, 1277, 717), RED), [at(solo, 2, 2), at(solo, 40, 40), at(solo, 1230, 680), at(solo, 1277, 717)]);
}

async function audioExports(w: World, editId: string): Promise<void> {
  process.stdout.write('\n3. audio only, with a moved clip: MP3 at -14 LUFS, WAV with loudness off, M4A at -16 LUFS\n');
  const clips = [{ start: 10, end: 16 }, { start: 2, end: 7.5 }];
  const cuts = cutsOf(clips);
  const total = cuts.reduce((s, c) => s + c.frames, 0) / FPS;
  for (const [format, target] of [['mp3', '-14'], ['wav', 'off'], ['m4a', '-16']] as const) {
    const rev = ((await http('GET', `/api/edits/${editId}`, w.token)).json.edit as { rev: number }).rev;
    await http('PUT', `/api/edits/${editId}`, w.token, { doc: { clips, people: { [w.cy]: { volume: 0.5 } }, audio: { loudness: target }, captions: { on: true } }, rev });
    const started = await http('POST', `/api/edits/${editId}/exports`, w.token, { kind: 'audio', audioFormat: format });
    const done = await follow((started.json.export as ExportView).id, w.token);
    ok(`${format}: ready, nothing reported as left out`, done.view.status === 'ready' && !done.view.skipped, done.view);
    const dl = await http('GET', `/api/exports/${done.view.id}/download`, w.token);
    const file = (dl.json.files as Array<{ name: string; url: string }>)[0];
    const out = path.join(w.work, `audio.${format}`);
    await saveTo(file.url, out);
    const p = probe(out);
    const codec = { mp3: 'mp3', wav: 'pcm_s16le', m4a: 'aac' }[format];
    ok(`${format}: named "${file.name}", ${codec}, no picture, ${total.toFixed(2)}s`, file.name === `Export check.${format}` && p.streams.length === 1 && p.streams[0].codec_name === codec && Math.abs(Number(p.format.duration) - total) <= 0.06, [file.name, p.streams, p.format.duration]);
    const loud = loudnessOf(out);
    if (target === 'off') ok('wav, loudness off: left at its own level, and not clipping', loud.tp <= -0.3, loud);
    else ok(`${format}: within 1 LU of ${target} LUFS, true peak at or under -1 dBTP`, Math.abs(loud.i - Number(target)) <= 1 && loud.tp <= -1, loud);
    const lag = soundLag(out, w.files.ann, cuts[1].startFrame / FPS + 0.2, cuts[1].srcStart + 0.2);
    const quiet = soundLag(out, w.files.cy, cuts[1].startFrame / FPS + 0.2, cuts[1].srcStart + 0.2);
    ok(`${format}: after the cut it plays the right moment (lag ${lag.ms.toFixed(2)} ms), Cy at half volume is in the mix`, Math.abs(lag.ms) <= 1 && lag.alike > 0.25 && quiet.alike > 0.1 && Math.abs(quiet.ms) <= 1, { lag, quiet });
  }
}

async function tracksExport(w: World, editId: string): Promise<void> {
  process.stdout.write('\n4. separate tracks: one edited file per person\n');
  const started = await http('POST', `/api/edits/${editId}/exports`, w.token, { kind: 'tracks' });
  const done = await follow((started.json.export as ExportView).id, w.token);
  ok('ready, with three files', done.view.status === 'ready' && done.view.files?.length === 3, done.view);
  const dl = await http('GET', `/api/exports/${done.view.id}/download`, w.token);
  const files = dl.json.files as Array<{ name: string; url: string; personId: string }>;
  ok('named per person', JSON.stringify(files.map((f) => f.name)) === JSON.stringify(['Export check - Ann.mp4', 'Export check - Bo.mp4', 'Export check - Cy.wav']), files.map((f) => f.name));
  const cuts = cutsOf([{ start: 10, end: 16 }, { start: 2, end: 7.5 }]);
  const frames = cuts.reduce((s, c) => s + c.frames, 0);
  const want = [{ size: [1280, 720], codecs: 'h264,aac', src: w.files.ann }, { size: [640, 480], codecs: 'h264,aac', src: w.files.boSound }, { size: null, codecs: 'pcm_s16le', src: w.files.cy }];
  for (const [i, f] of files.entries()) {
    const out = path.join(w.work, `track${i}${path.extname(f.name)}`);
    await saveTo(f.url, out);
    const p = probe(out);
    const v = p.streams.find((s) => s.codec_type === 'video');
    ok(`${f.name}: ${want[i].codecs}${want[i].size ? `, ${want[i].size?.join('x')}, ${frames} frames` : ''}, the edit's length`,
      p.streams.map((s) => s.codec_name).join(',') === want[i].codecs && Math.abs(Number(p.format.duration) - frames / FPS) <= 0.05 && (!want[i].size || (v?.width === want[i].size?.[0] && v?.height === want[i].size?.[1] && Number(v?.nb_frames) === frames)), [p.streams, p.format.duration]);
    const lag = soundLag(out, want[i].src, cuts[1].startFrame / FPS + 0.2, cuts[1].srcStart + 0.2);
    const other = soundLag(out, want[(i + 1) % 3].src, cuts[1].startFrame / FPS + 0.2, cuts[1].srcStart + 0.2);
    ok(`${f.name}: only their own sound, cut at the same moments (lag ${lag.ms.toFixed(2)} ms)`, Math.abs(lag.ms) <= 2 && lag.alike > 0.5 && other.alike < 0.15, { lag, other });
  }
}

async function failures(w: World, editId: string): Promise<void> {
  const { Export, Edit } = await import('../../models/Project');
  const { storedSize } = await import('../../services/export/storage');
  const tmp = path.join(os.tmpdir(), 'cue-exports');

  process.stdout.write('\n5. a missing file ends the export in plain words\n');
  const broken = await http('POST', '/api/edits', w.token, { recordingId: w.brokenRecordingId, name: 'Broken take' });
  const brokenEdit = (broken.json.edit as { id: string }).id;
  const started = await http('POST', `/api/edits/${brokenEdit}/exports`, w.token, { kind: 'video', resolution: '720p' });
  const failed = await follow((started.json.export as ExportView).id, w.token);
  ok('error, with the reason', failed.view.status === 'error' && failed.view.error === 'One person\'s video file is missing, so this export could not be made.', failed.view);
  ok('nothing left in the temp folder for it', !fs.existsSync(path.join(tmp, failed.view.id)));

  process.stdout.write('\n6. cancel mid-render\n');
  const rev = ((await http('GET', `/api/edits/${editId}`, w.token)).json.edit as { rev: number }).rev;
  await http('PUT', `/api/edits/${editId}`, w.token, { doc: { clips: [{ start: 0, end: TAKE_SEC }], audio: { loudness: 'off' } }, rev });
  const long = await http('POST', `/api/edits/${editId}/exports`, w.token, { kind: 'video', resolution: '1080p' });
  const id = (long.json.export as ExportView).id;
  let seen: ExportView | undefined;
  for (let i = 0; i < 400; i++) {
    seen = (await http('GET', `/api/exports/${id}`, w.token)).json.export as ExportView;
    if (seen.status !== 'queued' && (seen.progress > 0.2 || seen.status !== 'rendering')) break;
    await sleep(100);
  }
  const running = () => execFileSync('sh', ['-c', `ps -axo command | grep '[c]ue-exports/${id}' | wc -l`]).toString().trim();
  ok('it was rendering, with ffmpeg running', seen?.status === 'rendering' && Number(running()) > 0, { seen, ffmpeg: running() });
  const cancelled = await http('POST', `/api/exports/${id}/cancel`, w.token);
  ok('cancel answers with the cancelled export', cancelled.status === 200 && (cancelled.json.export as ExportView).status === 'cancelled', cancelled.json);
  await sleep(2500);
  ok('ffmpeg is gone and so are its temp files', running() === '0' && !fs.existsSync(path.join(tmp, id)), { ffmpeg: running(), dir: fs.existsSync(path.join(tmp, id)) });
  const after = await Export.findById(id).lean<{ status: string; files?: unknown[]; activeKey?: string }>();
  ok('the row stays cancelled, with no files, and the same export can be asked for again', after?.status === 'cancelled' && !after.files?.length && !after.activeKey, after);
  ok('cancelling again changes nothing', ((await http('POST', `/api/exports/${id}/cancel`, w.token)).json.export as ExportView).status === 'cancelled');

  process.stdout.write('\n7. the per-person limit\n');
  const edit = await Edit.findById(editId).lean<{ projectId: unknown; recordingId: unknown }>();
  const fake = await Export.insertMany(Array.from({ length: 5 }, () => ({ projectId: edit?.projectId, recordingId: edit?.recordingId, userId: w.host, name: 'limit', format: 'mp4', status: 'rendering', kind: 'video', heartbeatAt: new Date() })));
  const refused = await http('POST', `/api/edits/${editId}/exports`, w.token, { kind: 'audio' });
  ok('a sixth export in progress is refused (429) in plain words', refused.status === 429 && /5 exports in progress/.test(String(refused.json.message)), refused.json);
  await Export.deleteMany({ _id: { $in: fake.map((f) => f._id) } });

  process.stdout.write('\n8. an export whose worker died is picked up again\n');
  const doc = (await Edit.findById(editId).lean<{ timeline: unknown }>())?.timeline;
  const orphan = await Export.create({
    projectId: edit?.projectId, recordingId: edit?.recordingId, editId, userId: w.host, name: 'Export check', format: 'mp3', status: 'rendering', kind: 'audio',
    doc, rev: 1, progress: 0.4, heartbeatAt: new Date(Date.now() - 10 * 60_000), jobId: 'gone', activeKey: `orphan-${Date.now()}`,
  });
  const revived = await follow(String(orphan._id), w.token, 120_000);
  const row = await Export.findById(orphan._id).lean<{ recoveries?: number; files?: Array<{ key: string }> }>();
  ok('it was queued again and finished', revived.view?.status === 'ready' && row?.recoveries === 1, { view: revived.view, recoveries: row?.recoveries });

  process.stdout.write('\n9. deleting\n');
  const key = row?.files?.[0]?.key ?? '';
  ok('the finished file is in storage under uploads/exports/', key.startsWith(`uploads/exports/${w.host}/`) && (await storedSize(key)) !== null, key);
  ok('delete: 200, the row and the stored file are gone', (await http('DELETE', `/api/exports/${orphan._id}`, w.token)).status === 200 && !(await Export.exists({ _id: orphan._id })) && (await storedSize(key)) === null);
  const rest = await Export.find({ editId }).lean<Array<{ files?: Array<{ key: string }> }>>();
  const keys = rest.flatMap((r) => (r.files ?? []).map((f) => f.key));
  ok('the edit still lists its other exports, newest first', ((await http('GET', `/api/edits/${editId}/exports`, w.token)).json.exports as ExportView[]).length === rest.length && keys.length >= 6, { rows: rest.length, keys: keys.length });
  await deleteForever(w, editId, brokenEdit, keys);
}

/** Deleting an edit puts it in the Trash with its exports; Delete forever removes every row and stored file, covers included. */
async function deleteForever(w: World, editId: string, brokenEdit: string, keys: string[]): Promise<void> {
  const { Export, Edit } = await import('../../models/Project');
  const { storedSize, uploadFile } = await import('../../services/export/storage');
  const stored = async (list: string[]) => (await Promise.all(list.map((k) => storedSize(k)))).filter((s) => s !== null).length;
  // Covers made in the thumbnail designer for the edit and for one export: their own stored files.
  const jpg = path.join(w.work, 'cover.jpg');
  ff(['-f', 'lavfi', '-i', 'color=c=red:s=64x36', '-frames:v', '1', jpg]);
  const editCover = `thumbnails/custom/${crypto.randomUUID()}.jpg`;
  const exportCover = `thumbnails/custom/${crypto.randomUUID()}.jpg`;
  await uploadFile(editCover, jpg, 'image/jpeg');
  await uploadFile(exportCover, jpg, 'image/jpeg');
  await Edit.updateOne({ _id: editId }, { $set: { thumbnail: editCover } });
  await Export.updateOne({ editId, status: 'ready' }, { $set: { thumbnail: exportCover } });
  const all = [...keys, editCover, exportCover];

  const rows = await Export.countDocuments({ editId });
  const del = await http('DELETE', `/api/edits/${editId}`, w.token);
  ok('deleting the edit moves it to the Trash (200, trashed)', del.status === 200 && del.json.trashed === true, del.json);
  ok('in the Trash its exports and files are kept, so it can be restored', (await Export.countDocuments({ editId })) === rows && (await stored(all)) === all.length, { files: await stored(all), of: all.length });
  const gone = await http('DELETE', `/api/trash/edit/${editId}`, w.token);
  ok('delete forever: 200, the edit and its exports are gone', gone.status === 200 && !(await Edit.exists({ _id: editId })) && (await Export.countDocuments({ editId })) === 0, gone.json);
  const left = await stored(keys);
  ok('and every stored file of the exports', left === 0, { left });
  ok('and the covers of the edit and of its export', (await storedSize(editCover)) === null && (await storedSize(exportCover)) === null);
  await http('DELETE', `/api/edits/${brokenEdit}`, w.token);
  await http('DELETE', `/api/trash/edit/${brokenEdit}`, w.token);
}

async function main() {
  await mongoose.connect(RUN_MONGO);
  const { default: User } = await import('../../models/User');
  const { Recording, Project, Edit, Export } = await import('../../models/Project');
  const { Track } = await import('../../models/Track');
  const { uploadFile } = await import('../../services/export/storage');
  const { deleteObject } = await import('../../services/r2Service');

  const hostUser = await User.findOne({ email: HOST_EMAIL });
  if (!hostUser) throw new Error(`The e2e account ${HOST_EMAIL} does not exist in this database`);
  const stamp = Date.now();
  const strangerUser = await User.create({ name: 'Export Check Stranger', email: `export-check-stranger-${stamp}@test.local`, password: `Chk-${stamp}-pass` });
  const tokenFor = (u: { _id: unknown; email: string; tokenVersion?: number }) =>
    jwt.sign({ userId: String(u._id), email: u.email, tv: u.tokenVersion ?? 0 }, process.env.JWT_SECRET as string, { expiresIn: '30m' });
  const host = hostUser._id as mongoose.Types.ObjectId;
  const project = await Project.create({ userId: host, name: `export check ${stamp}` });
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'export-check-'));
  const keys: string[] = [];
  const recordings: mongoose.Types.ObjectId[] = [];

  async function take(name: string, people: Array<{ id: mongoose.Types.ObjectId; name: string; tracks: Array<{ file: string; type: 'video' | 'audio'; sourceType: string; format: string; width?: number; height?: number; missing?: boolean }> }>) {
    const rec = await Recording.create({
      projectId: project._id, name, duration: TAKE_SEC, status: 'ready',
      participants: people.map((p) => ({ participantId: p.id, participantName: p.name, role: 'guest', tracks: [], recordingStart: new Date() })),
    });
    recordings.push(rec._id as mongoose.Types.ObjectId);
    for (const p of people) for (const t of p.tracks) {
      const key = `uploads/${t.type}/export-check-${stamp}-${path.basename(t.file)}${t.missing ? '-missing' : ''}`;
      if (!t.missing && !keys.includes(key)) { await uploadFile(key, t.file, t.format); keys.push(key); }
      await Track.create({
        recordingId: rec._id, participantId: p.id, sourceId: `take-${p.id}-${t.sourceType}`, sourceType: t.sourceType, sourceName: `${p.name} (${t.sourceType})`, type: t.type,
        s3Bucket: 'chk', s3Key: key, url: key, size: fs.statSync(t.file).size, codec: 'chk', bitrate: 0, duration: TAKE_SEC, format: t.format, status: 'ready',
        ...(t.width ? { width: t.width, height: t.height } : {}),
      });
    }
    return String(rec._id);
  }

  try {
    process.stdout.write('building and uploading the take\n');
    const files = fixtures(work);
    const [ann, bo, cy] = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
    const recordingId = await take('Export check take', [
      { id: ann, name: 'Ann', tracks: [{ file: files.ann, type: 'video', sourceType: 'camera', format: 'video/mp4', width: 1280, height: 720 }] },
      { id: bo, name: 'Bo', tracks: [{ file: files.boVideo, type: 'video', sourceType: 'camera', format: 'video/webm', width: 640, height: 480 }, { file: files.boSound, type: 'audio', sourceType: 'mic', format: 'audio/webm' }] },
      { id: cy, name: 'Cy', tracks: [{ file: files.cy, type: 'audio', sourceType: 'mic', format: 'audio/wav' }] },
    ]);
    const brokenRecordingId = await take('Broken take', [
      { id: ann, name: 'Ann', tracks: [{ file: files.ann, type: 'video', sourceType: 'camera', format: 'video/mp4', width: 1280, height: 720, missing: true }] },
    ]);
    const w: World = { token: tokenFor(hostUser), stranger: tokenFor(strangerUser), host, work, files, ann: String(ann), bo: String(bo), cy: String(cy), recordingId, brokenRecordingId };
    const made = await http('POST', '/api/edits', w.token, { recordingId, name: 'Export check' });
    const edit = made.json.edit as { id: string; rev: number };
    if (made.status !== 201) throw new Error(`Could not make the edit: ${JSON.stringify(made.json)}`);

    await access(w, edit.id);
    await videoExport(w, edit.id, edit.rev);
    await audioExports(w, edit.id);
    await tracksExport(w, edit.id);
    await failures(w, edit.id);
  } finally {
    const left = await Export.find({ recordingId: { $in: recordings } }).lean<Array<{ _id: unknown; files?: Array<{ key: string }> }>>();
    for (const row of left) await http('POST', `/api/exports/${row._id}/cancel`, jwt.sign({ userId: String(host), email: HOST_EMAIL, tv: hostUser.tokenVersion ?? 0 }, process.env.JWT_SECRET as string, { expiresIn: '5m' }));
    await Promise.all([...keys, ...left.flatMap((r) => (r.files ?? []).map((f) => f.key))].map((k) => deleteObject(k)));
    await Export.deleteMany({ recordingId: { $in: recordings } });
    await Edit.deleteMany({ recordingId: { $in: recordings } });
    await Track.deleteMany({ recordingId: { $in: recordings } });
    await Recording.deleteMany({ _id: { $in: recordings } });
    await Project.deleteOne({ _id: project._id });
    await User.deleteOne({ _id: strangerUser._id });
    fs.rmSync(work, { recursive: true, force: true });
    await mongoose.disconnect();
  }

  process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}

main().catch((err) => {
  process.stderr.write(`check crashed: ${(err as Error).stack ?? err}${(err as { cause?: unknown }).cause ? `\ncause: ${String((err as { cause?: unknown }).cause)}` : ''}\n`);
  process.exit(1);
});
