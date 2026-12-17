// The length of an edited export of an ADDED file (not recorded in Cue) with a cut, with real ffmpeg,
// through the export's own planner and renderers (planTimeline, planChunks, renderVideo, renderAudio,
// endCard) as exportJobs.renderPicture runs them. No Mongo, no R2, no browser.
//
// Why: e2e/upload-edit.spec.ts measured a 39 s file for a 37 s edit and the cause was not obvious.
// It was the "Made with Cue" end card (Free plan, endCard.ts, 2 s), not the cut: the cut of an
// uploaded HEVC phone file held upright is frame-exact, picture and sound. This pins both halves:
// - without the card the file is exactly the edit's length (frames and seconds, picture = sound),
//   and the picture just after the cut is the source's picture just after the removed part;
// - with the card the file is the edit's length + END_CARD_SEC, the sound padded with silence.
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-upload-length.check.ts
//
// Needs ffmpeg with libx265. Media is small (180x320 shown, 12 s) and removed at the end.

import { execFileSync, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { sanitizeEditDoc } from '../../../utils/editSchema';
import type { EditSource } from '../../editSource';
import { sliceCuts } from '../planAudio';
import { planChunks } from '../planChunks';
import { planTimeline, samplesPerFrame } from '../planTimeline';
import { assertVideo, joinVideo, renderChunks } from '../renderVideo';
import { mixAudio, slicePerson } from '../renderAudio';
import { addEndCard, END_CARD_SEC } from '../endCard';

let failed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (!ok) failed++;
  process.stdout.write(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${detail !== undefined ? ` (${JSON.stringify(detail)})` : ''}\n`);
}

const FPS = 30;
const SOURCE_SEC = 12;
const CUT = { from: 2, to: 5 };
const EDIT_SEC = SOURCE_SEC - (CUT.to - CUT.from);

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'export-upload-length-'));
const ctx = { signal: new AbortController().signal, workDir: work };
const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);

/** Like an iPhone held upright: HEVC stored wide (320x180) with a 90 degree display rotation, AAC sound. */
const stored = path.join(work, 'stored.mov');
const upload = path.join(work, 'phone clip.mov');
ff(['-f', 'lavfi', '-i', `testsrc2=s=320x180:r=${FPS}`, '-f', 'lavfi', '-i', 'sine=frequency=300:sample_rate=48000', '-t', String(SOURCE_SEC),
  '-c:v', 'libx265', '-tag:v', 'hvc1', '-x265-params', 'log-level=error', '-pix_fmt', 'yuv420p', '-c:a', 'aac', stored]);
ff(['-display_rotation', '90', '-i', stored, '-c', 'copy', upload]);

const A = 'a'.repeat(24);
const source: Pick<EditSource, 'people'> = {
  people: [{ id: A, name: 'Phone', video: { trackId: 'up', url: '', format: 'video/quicktime', duration: SOURCE_SEC, width: 180, height: 320, hasAudio: true, fps: FPS } }],
};
const sanitized = sanitizeEditDoc({ v: 1, format: 'portrait', clips: [{ id: 'a', start: 0, end: CUT.from }, { id: 'b', start: CUT.to, end: SOURCE_SEC }] }, SOURCE_SEC);
if (!sanitized.ok) throw new Error(sanitized.message);
const plan = planTimeline(sanitized.doc, source, '720p', FPS);

/** Renders the plan like exportJobs.renderPicture: chunks, the take's sound, the end card when asked, joined. */
async function exportIt(file: string, endCard: boolean) {
  const parts = await renderChunks({ name: path.basename(file, '.mp4'), chunks: planChunks(plan.segments, undefined, undefined, FPS), canvas: plan.canvas, concurrency: 2, inputFor: () => upload }, ctx);
  const total = plan.totalFrames * samplesPerFrame(FPS);
  const pcm = path.join(work, `${path.basename(file)}.pcm`);
  await slicePerson(upload, 1, sliceCuts(plan.cuts, FPS), total, pcm, ctx);
  const mix = path.join(work, `${path.basename(file)}.m4a`);
  await mixAudio({ voices: [{ path: pcm, channels: 1, gain: 1 }], sounds: [], totalSamples: total, loudness: 'off', format: 'm4a', outPath: mix }, ctx);
  const card = endCard ? await addEndCard({ canvas: plan.canvas, fps: FPS, site: 'app.cue.test', audioPath: mix, pictureFrames: plan.totalFrames }, ctx) : null;
  await joinVideo(card ? [...parts, card.part] : parts, card ? card.audioPath : mix, file, ctx, undefined, FPS);
  return assertVideo(file, plan.totalFrames + (card?.frames ?? 0), plan.canvas, true, FPS);
}

const durationOf = (file: string, stream: 'v' | 'a'): number =>
  Number(execFileSync('ffprobe', ['-v', 'error', '-select_streams', `${stream}:0`, '-show_entries', 'stream=duration', '-of', 'csv=p=0', file]).toString().trim());

/** Mean absolute difference (0-255, grey) between frame `a` of one file and frame `b` of another, at the export's size. */
function frameDiff(fileA: string, a: number, fileB: string, b: number): number {
  const pick = (n: number) => `select=eq(n\\,${n}),scale=${plan.canvas.w}:${plan.canvas.h},format=gray`;
  const grab = (file: string, n: number): Buffer => spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', pick(n), '-frames:v', '1', '-f', 'rawvideo', '-'], { maxBuffer: 64 * 1024 * 1024 }).stdout;
  const x = grab(fileA, a);
  const y = grab(fileB, b);
  if (!x.length || x.length !== y.length) return 255;
  let sum = 0;
  for (let i = 0; i < x.length; i += 7) sum += Math.abs(x[i] - y[i]);
  return sum / Math.ceil(x.length / 7);
}

/** Seconds of silence at the end of the file's sound (silencedetect), 0 when none. */
function silentTail(file: string): number {
  const res = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'silencedetect=n=-50dB:d=0.5', '-f', 'null', '-'], { encoding: 'utf8' });
  const start = /silence_start: ([\d.]+)/.exec(res.stderr);
  return start ? durationOf(file, 'a') - Number(start[1]) : 0;
}

async function main(): Promise<void> {
  check(plan.totalFrames === EDIT_SEC * FPS, 'the edit is the source minus the cut', { frames: plan.totalFrames, want: EDIT_SEC * FPS });
  check(plan.canvas.w < plan.canvas.h, 'the upright upload exports upright', plan.canvas);

  const plain = path.join(work, 'plain.mp4');
  const p = await exportIt(plain, false);
  check(p.frames === EDIT_SEC * FPS && Math.abs(p.durationSec - EDIT_SEC) < 0.05, 'no card: the file is exactly the edit', { frames: p.frames, sec: p.durationSec });
  check(Math.abs(durationOf(plain, 'a') - EDIT_SEC) < 0.05, 'no card: the sound is as long as the picture', durationOf(plain, 'a'));
  // Frame just before and just after the cut, against the source frames they come from.
  const before = CUT.from * FPS - 1;
  check(frameDiff(plain, before, upload, before) < 3, 'the last frame before the cut is the source frame at that time', frameDiff(plain, before, upload, before));
  const after = CUT.from * FPS;
  const fromSource = CUT.to * FPS;
  check(frameDiff(plain, after, upload, fromSource) < 3, 'the first frame after the cut is the source frame at the cut\'s end', frameDiff(plain, after, upload, fromSource));
  check(frameDiff(plain, after, upload, after) > 3, 'the removed part is not in the file', frameDiff(plain, after, upload, after));

  const carded = path.join(work, 'carded.mp4');
  const c = await exportIt(carded, true);
  const want = EDIT_SEC + END_CARD_SEC;
  check(c.frames === want * FPS && Math.abs(c.durationSec - want) < 0.05, `with the end card: the edit + ${END_CARD_SEC} s`, { frames: c.frames, sec: c.durationSec });
  check(Math.abs(durationOf(carded, 'a') - want) < 0.05, 'with the end card: the sound is padded to the card\'s end', durationOf(carded, 'a'));
  const tail = silentTail(carded);
  check(Math.abs(tail - END_CARD_SEC) < 0.1, 'with the end card: only the card is silent', tail);
  check(frameDiff(carded, after, upload, fromSource) < 3, 'with the end card: the cut is the same', frameDiff(carded, after, upload, fromSource));
}

main()
  .catch((e: Error) => { failed++; process.stdout.write(`  FAIL threw: ${e.message}\n`); })
  .finally(() => {
    fs.rmSync(work, { recursive: true, force: true });
    process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nALL PASS\n');
    process.exit(failed ? 1 : 0);
  });
