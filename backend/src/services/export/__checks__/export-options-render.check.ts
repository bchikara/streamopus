// Real ffmpeg check for export options: frame rate, a part of the edit, a still frame, a GIF and chapters,
// rendered through the export's own planner and renderers (planTimeline, planRange, planChunks, renderVideo,
// renderAudio, renderExtras) from generated test media. No Mongo, no R2, no browser (added layers and
// captions are drawn by the browser and are not part of this check).
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-options-render.check.ts
//
// Media is tiny (320x240, a few seconds) and removed at the end.

import { execFileSync, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { sanitizeEditDoc, type EditDoc } from '../../../utils/editSchema';
import type { EditSource } from '../../editSource';
import { sliceCuts } from '../planAudio';
import { planChunks, type Encoder } from '../planChunks';
import { planTimeline, samplesPerFrame, type TimelinePlan } from '../planTimeline';
import { rangeWindow, stillWindow, windowCuts, windowSegments, type FrameWindow } from '../planRange';
import { fileChapters } from '../planChapters';
import { assertVideo, joinVideo, renderChunks } from '../renderVideo';
import { mixAudio, slicePerson } from '../renderAudio';
import { addChapters, gifFrom, stillFrom } from '../renderExtras';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) { pass++; process.stdout.write(`  ok   ${name}${detail !== undefined ? ` (${JSON.stringify(detail)})` : ''}\n`); }
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'export-options-check-'));
const ctx = { signal: new AbortController().signal, workDir: work };
const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
const probe = (file: string, entries: string): Record<string, unknown> => JSON.parse(execFileSync('ffprobe', ['-v', 'error', ...entries.split(' '), '-of', 'json', file]).toString());

/** A 25 fps camera with a frame counter burnt in, and a 440 Hz tone (8 s). */
const camera = path.join(work, 'cam.mp4');
ff(['-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=25:duration=8', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=8', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', camera]);

const A = 'a'.repeat(24);
const source: Pick<EditSource, 'people'> = { people: [{ id: A, name: 'Ann', video: { trackId: 'cam', url: '', format: 'video/mp4', duration: 8, width: 320, height: 240, hasAudio: true, fps: 25 } }] };
const sanitized = sanitizeEditDoc({ v: 1, format: 'landscape', clips: [{ id: 'a', start: 0.5, end: 3.3 }, { id: 'b', start: 4.1, end: 7.4 }] }, 8);
if (!sanitized.ok) throw new Error(sanitized.message);
const doc: EditDoc = sanitized.doc;
const inputFor = () => camera;

/** Renders frames [w.from, w.to) of the plan (all when no window) to `file`, with the take's sound when asked. */
async function render(plan: TimelinePlan, fps: number, file: string, w?: FrameWindow, withSound = true, encoder?: Encoder) {
  const win = w ?? { from: 0, to: plan.totalFrames };
  const segments = w ? windowSegments(plan.segments, w, fps) : plan.segments;
  const parts = await renderChunks({ name: path.basename(file, '.mp4'), chunks: planChunks(segments, undefined, undefined, fps), canvas: plan.canvas, concurrency: 2, inputFor, ...(encoder ? { encoder } : {}) }, ctx);
  const frames = win.to - win.from;
  let audio: string | null = null;
  if (withSound) {
    const pcm = path.join(work, `${path.basename(file)}.pcm`);
    const cuts = w ? windowCuts(plan.cuts, w, fps) : plan.cuts;
    await slicePerson(camera, 1, sliceCuts(cuts, fps), frames * samplesPerFrame(fps), pcm, ctx);
    audio = path.join(work, `${path.basename(file)}.m4a`);
    await mixAudio({ voices: [{ path: pcm, channels: 1, gain: 1 }], sounds: [], totalSamples: frames * samplesPerFrame(fps), loudness: 'off', format: 'm4a', outPath: audio }, ctx);
  }
  await joinVideo(parts, audio, file, ctx, undefined, fps);
  for (const p of parts) fs.rmSync(p.path, { force: true });
  return assertVideo(file, frames, plan.canvas, withSound, fps);
}

/** PSNR (dB) of frame `a` of one file against frame `b` of another, both as RGB (ffmpeg's average, on stderr). */
function framePsnr(fileA: string, a: number, fileB: string, b: number): number {
  const pick = (n: number) => `select=eq(n\\,${n}),setpts=PTS-STARTPTS,format=rgb24`;
  const res = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', fileA, '-i', fileB, '-filter_complex', `[0:v]${pick(a)}[x];[1:v]${pick(b)}[y];[x][y]psnr`, '-f', 'null', '-'], { encoding: 'utf8' });
  const m = /average:(inf|[\d.]+)/.exec(res.stderr);
  return m ? (m[1] === 'inf' ? Infinity : Number(m[1])) : -1;
}

async function main() {
  // 1. A 25 fps export: the right frame count and length.
  const p25 = planTimeline(doc, source, '720p', 25);
  const full25 = path.join(work, 'full25.mp4');
  const c25 = await render(p25, 25, full25);
  const s25 = probe(full25, '-show_entries stream=r_frame_rate,nb_frames,codec_type') as { streams: Array<{ codec_type: string; r_frame_rate: string; nb_frames: string }> };
  const v25 = s25.streams.find((s) => s.codec_type === 'video');
  check(c25.frames === 153 && v25?.r_frame_rate === '25/1', '25 fps export: 6.1 s of edit is 153 frames at 25/1', { frames: c25.frames, rate: v25?.r_frame_rate });
  check(Math.abs(c25.durationSec - 6.12) < 0.03 && Math.abs((c25.audioSec ?? 0) - 6.12) < 0.03, '25 fps export: picture and sound 6.12 s', { video: c25.durationSec, audio: c25.audioSec });
  const kb25 = fs.statSync(full25).size / 1000;

  // The same edit at 30 and 60: the length does not change with the rate.
  const p60 = planTimeline(doc, source, '720p', 60);
  const full60 = path.join(work, 'full60.mp4');
  const c60 = await render(p60, 60, full60);
  check(c60.frames === 366 && Math.abs(c60.durationSec - 6.1) < 0.03, '60 fps export: 366 frames, same length', { frames: c60.frames, sec: c60.durationSec });
  fs.rmSync(full60, { force: true });

  // 2. A range: 1.0 s to 3.6 s of the edit (crosses the cut at 2.8 s).
  const w = rangeWindow(p25.totalFrames, 1.0, 3.6, 25) as FrameWindow;
  const part = path.join(work, 'part25.mp4');
  const cp = await render(p25, 25, part, w);
  check(cp.frames === 65 && Math.abs(cp.durationSec - 2.6) < 0.03, 'range 1.0-3.6 s: 65 frames, 2.6 s', { frames: cp.frames, sec: cp.durationSec, audio: cp.audioSec });
  const same = [0, 30, 64].map((k) => framePsnr(part, k, full25, w.from + k));
  check(same.every((d) => d > 30), 'range: its frames are the full export\'s frames at the same edit time (PSNR dB)', same.map((d) => Math.round(d * 10) / 10));
  const shifted = framePsnr(part, 30, full25, w.from + 40);
  check(shifted < same[1] - 3, 'range: and not some other frame (PSNR 10 frames off is lower)', Math.round(shifted * 10) / 10);

  // 2b. A range whose edges cut through a 1 s cross dissolve: the frames it keeps are the full export's.
  const tdoc = sanitizeEditDoc({ ...doc, transitions: [{ clip: 'b', kind: 'dissolve', dur: 1 }] }, 8);
  if (!tdoc.ok) throw new Error(tdoc.message);
  const pt = planTimeline(tdoc.doc, source, '720p', 25);
  const fullT = path.join(work, 'fullT.mp4');
  await render(pt, 25, fullT, undefined, false);
  const tw = rangeWindow(pt.totalFrames, 2.6, 3.0, 25) as FrameWindow;
  const partT = path.join(work, 'partT.mp4');
  const ct = await render(pt, 25, partT, tw, false);
  const inT = [0, 5, 9].map((k) => framePsnr(partT, k, fullT, tw.from + k));
  check(ct.frames === 10 && inT.every((d) => d > 30), 'range inside a dissolve: 10 frames, each the full export\'s (PSNR dB)', inT.map((d) => Math.round(d * 10) / 10));
  for (const f of [fullT, partT]) fs.rmSync(f, { force: true });

  // 3. A still at 4.0 s of the edit: the full export's frame 100, full size, PNG.
  const sw = stillWindow(p25.totalFrames, 4.0, 25) as FrameWindow;
  const one = path.join(work, 'still.mp4');
  await render(p25, 25, one, sw, false, { crf: 0, preset: 'veryfast' });
  const png = path.join(work, 'still.png');
  await stillFrom(one, png, ctx);
  const ps = probe(png, '-show_entries stream=width,height,codec_name') as { streams: Array<{ width: number; height: number; codec_name: string }> };
  check(sw.from === 100 && ps.streams[0].codec_name === 'png' && ps.streams[0].width === 1280 && ps.streams[0].height === 720, 'still: frame 100 as a 1280x720 PNG', ps.streams[0]);
  const stillPsnr = framePsnr(png, 0, full25, 100);
  const nextPsnr = framePsnr(png, 0, full25, 104);
  check(stillPsnr > 30 && stillPsnr > nextPsnr + 3, 'still: matches the export\'s frame at that time (PSNR), not a neighbour', { at: Math.round(stillPsnr * 10) / 10, fourOn: Math.round(nextPsnr * 10) / 10 });

  // 4. A GIF: 3 s at 15 fps, 480 wide.
  const p15 = planTimeline(doc, source, '720p', 15);
  const gw = rangeWindow(p15.totalFrames, 0.5, 3.5, 15) as FrameWindow;
  const gmp4 = path.join(work, 'gif.mp4');
  await render(p15, 15, gmp4, gw, false);
  const gif = path.join(work, 'out.gif');
  await gifFrom(gmp4, gif, 480, ctx);
  const gp = probe(gif, '-count_frames -show_entries stream=width,height,nb_read_frames:format=duration') as { streams: Array<{ width: number; height: number; nb_read_frames: string }>; format: { duration: string } };
  const gifKb = fs.statSync(gif).size / 1000;
  check(gp.streams[0].width === 480 && gp.streams[0].height === 270 && Number(gp.streams[0].nb_read_frames) === 45, 'GIF: 45 frames (3 s at 15 fps), 480x270', gp.streams[0]);
  check(Math.abs(Number(gp.format.duration) - 3) < 0.1, 'GIF: 3 s long', Number(gp.format.duration));
  check(gifKb < 3000, 'GIF: under 3 MB (test pattern is a worst case: every pixel moves)', Math.round(gifKb));

  // 5. Chapters in MP4, M4A and MP3, at edited times.
  // 'Cut away' (3.4-4.0 s of the take) is all in the cut between the clips; 'Second, part' starts at 4.0, in the cut, and its material resumes at 4.1 (edit 2.8 s).
  const ch = fileChapters(doc, [{ startSec: 0, title: 'Hello' }, { startSec: 3.4, title: 'Cut away' }, { startSec: 4.0, title: 'Second, part' }], p25.durationSec, 25);
  check(JSON.stringify(ch.map((c) => [c.start, c.title])) === JSON.stringify([[0, 'Hello'], [2.8, 'Second, part']]), 'chapters mapped to the edit (one cut away, one moved to where it resumes)', ch);
  const m4a = path.join(work, 'mix.m4a');
  const mp3 = path.join(work, 'mix.mp3');
  ff(['-i', full25, '-vn', '-c:a', 'copy', m4a]);
  ff(['-i', full25, '-vn', '-c:a', 'libmp3lame', '-q:a', '6', mp3]);
  await addChapters(full25, ch, 'mp4', ctx);
  await addChapters(m4a, ch, 'm4a', ctx);
  await addChapters(mp3, ch, 'mp3', ctx);
  for (const f of [full25, m4a, mp3]) {
    const pc = probe(f, '-show_chapters') as { chapters: Array<{ start_time: string; end_time: string; tags?: { title?: string } }> };
    const got = pc.chapters.map((c) => [Math.round(Number(c.start_time) * 100) / 100, Math.round(Number(c.end_time) * 100) / 100, c.tags?.title]);
    check(JSON.stringify(got) === JSON.stringify([[0, 2.8, 'Hello'], [2.8, 6.12, 'Second, part']]), `chapters in ${path.extname(f)}: ffprobe shows them at the right times`, got);
  }
  const after = await assertVideo(full25, 153, p25.canvas, true, 25);
  check(after.frames === 153, 'MP4 with chapters still holds every frame and its sound');
  process.stdout.write(`  sizes: 25 fps full ${Math.round(kb25)} KB, GIF ${Math.round(gifKb)} KB\n`);
}

main().catch((error: Error) => { fail++; process.stdout.write(`  FAIL ${error.message}\n`); }).finally(() => {
  fs.rmSync(work, { recursive: true, force: true });
  process.stdout.write(`export-options-render: ${pass} passed, ${fail} failed\n`);
  if (fail > 0) process.exit(1);
});
