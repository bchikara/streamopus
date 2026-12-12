// Renders speed changes, reverse and a freeze frame through the real export path and measures the result.
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-speed-render.check.ts
//   needs: ffmpeg
//
// A tiny generated take (3 s, 64x36, 30 fps) whose brightness says which frame it is (20 + 2.4 * frame),
// and a 440 Hz tone that gets louder over the take (so its loudness says which moment of the take is
// playing). The edit plays: 0-2 s at 2x, 0.1-2.9 s backwards (longer than one reversed piece, so it is
// cut into pieces), a 1 s freeze frame of 1.5 s, 2-2.5 s at 0.5x, 0.5-2.5 s backwards at 2x. The picture
// goes through planSolo, planChunks and renderChunks (the separate-tracks path, which uses the same
// chunk graph as the full export) and the sound through sliceCuts and slicePerson. Checked: the file
// holds exactly the planned frames; every frame shows the take's frame the editor's clock maps to
// (within one frame); the tone stays at 440 Hz at 2x and at 0.5x (pitch kept); the sound at 2x and 0.5x
// comes from the right moments of the take; reversed and frozen parts are silent.

import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { sanitizeEditDoc } from '../../../utils/editSchema';
import { sourceAt, editedLength } from '../../../utils/clipTime';
import { planChunks } from '../planChunks';
import { sliceCuts } from '../planAudio';
import { frameCuts, FPS, planSolo, SAMPLE_RATE, SAMPLES_PER_FRAME } from '../planTimeline';
import { slicePerson } from '../renderAudio';
import { joinVideo, renderChunks } from '../renderVideo';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) { pass++; process.stdout.write(`  ok   ${name}${detail !== undefined ? `  ${JSON.stringify(detail)}` : ''}\n`); } else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const W = 64;
const H = 36;
const TAKE = 3;

/**
 * Mean brightness of each frame of a file, decoded the same way for the take and the export: the stored luma itself
 * (the export names BT.709 and the take names nothing, so a converted gray would read them differently).
 */
function brightness(file: string, w: number, h: number): number[] {
  const raw = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file, '-vf', 'extractplanes=y', '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1'], { maxBuffer: 64 * 1024 * 1024 });
  const out: number[] = [];
  for (let f = 0; f < raw.length / (w * h); f++) {
    let s = 0;
    for (const v of raw.subarray(f * w * h, (f + 1) * w * h)) s += v;
    out.push(s / (w * h));
  }
  return out;
}

/** Which frame of the take a brightness is (between two frames: a fraction), from the take's own frames. */
function frameOfTake(take: number[], luma: number): number {
  for (let i = 1; i < take.length; i++) if (luma <= take[i]) return i - 1 + Math.max(0, (luma - take[i - 1]) / Math.max(1e-6, take[i] - take[i - 1]));
  return take.length - 1;
}

/** Zero crossings upwards per second over a stretch of samples: the tone's frequency. */
function frequency(a: Int16Array, from: number, to: number): number {
  let n = 0;
  for (let i = from + 1; i < to; i++) if (a[i - 1] < 0 && a[i] >= 0) n++;
  return n / ((to - from) / SAMPLE_RATE);
}
function rms(a: Int16Array, from: number, to: number): number {
  let s = 0;
  for (let i = from; i < to; i++) s += a[i] * a[i];
  return Math.sqrt(s / Math.max(1, to - from)) / 32768;
}

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'export-speed-'));
  const ctx = { signal: new AbortController().signal, workDir: dir };
  try {
    const video = path.join(dir, 'take.mp4');
    const wav = path.join(dir, 'take.wav');
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=black:s=${W}x${H}:r=${FPS}:d=${TAKE}`, '-vf', "geq=lum='20+2.4*N':cb=128:cr=128", '-c:v', 'libx264', '-qp', '0', '-g', '15', '-pix_fmt', 'yuv420p', video]);
    // Amplitude 0.1 at 0 s rising to 0.7 at 3 s: the level says which moment of the take is heard.
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=${SAMPLE_RATE}:duration=${TAKE}`, '-af', "volume='(0.1+0.2*t)*2':eval=frame", '-ac', '1', '-c:a', 'pcm_s16le', wav]);

    const clips = [
      { id: 'fast', start: 0, end: 2, speed: 2 },
      { id: 'back', start: 0.1, end: 2.9, reverse: true },
      { id: 'still', start: 1.5, end: 1.5, hold: 1 },
      { id: 'slow', start: 2, end: 2.5, speed: 0.5 },
      { id: 'back2', start: 0.5, end: 2.5, speed: 2, reverse: true },
    ];
    const r = sanitizeEditDoc({ clips }, TAKE);
    if (!r.ok) throw new Error(r.message);
    const doc = r.doc;
    check(JSON.stringify(doc.clips) === JSON.stringify(clips), 'the document keeps speed, reverse and the freeze frame', doc.clips);

    // Picture.
    const person = { id: '0'.repeat(23) + '1', name: 'Ann', video: { trackId: 'v', url: '', format: 'video/mp4', duration: TAKE, width: W, height: H } };
    const plan = planSolo(doc, 'v', { width: W, height: H }, person.id, { people: [person] });
    const chunks = planChunks(plan.segments);
    check(chunks.every((c) => c.pieces.every((p) => !p.reverse || p.frames <= 60)), 'reversed pieces are at most two seconds', chunks.map((c) => c.pieces.map((p) => p.frames)));
    const files = await renderChunks({ name: 'v', chunks, canvas: plan.canvas, inputFor: () => video, concurrency: 1 }, ctx);
    const out = path.join(dir, 'out.mp4');
    await joinVideo(files, null, out, ctx);
    const takeLuma = brightness(video, W, H);
    const shown = brightness(out, plan.canvas.w, plan.canvas.h).map((l) => frameOfTake(takeLuma, l));
    const frames = shown.length;
    const planned = Math.round(doc.clips.reduce((s, c) => s + editedLength(c), 0) * FPS);
    check(frames === plan.totalFrames && frames === planned, 'the file holds exactly the planned frames', { frames, planned: plan.totalFrames, fromLengths: planned });
    // What the editor's clock says each frame shows (utils/clipTime.ts sourceAt), as a frame of the take.
    const misses: Array<{ f: number; want: number; got: number; clip: string }> = [];
    let at = 0;
    let exactFrames = 0;
    const offBy: string[] = [];
    for (const c of doc.clips) {
      const n = Math.round(editedLength(c) * FPS);
      for (let k = 0; k < n; k++) {
        const want = Math.min(TAKE * FPS - 1, sourceAt(c, k / FPS) * FPS);
        const got = shown[at + k];
        if (Math.round(got) === Math.floor(want + 1e-6)) exactFrames++;
        else offBy.push(`${c.id}:${k}:${(got - want).toFixed(1)}`);
        if (Math.abs(got - want) > 1.01) misses.push({ f: at + k, want: Number(want.toFixed(2)), got: Number(got.toFixed(2)), clip: c.id });
      }
      at += n;
    }
    check(misses.length === 0, 'every frame shows the moment of the take the preview clock maps it to (within one frame)', misses.slice(0, 8));
    check(misses.length === 0 && exactFrames === frames, 'and on the very frame (the take frame at or just before that moment)', { exact: exactFrames, of: frames, offBy: offBy.slice(0, 70) });
    const sample = (f: number) => Number(shown[f].toFixed(1));
    check(true, 'frames shown (2x start/end, reversed start/end, freeze, 0.5x)', { fast: [sample(0), sample(29)], back: [sample(30), sample(113)], still: [sample(114), sample(143)], slow: [sample(144), sample(145), sample(173)], back2: [sample(174), sample(203)] });

    // Sound.
    const cuts = frameCuts(doc);
    const total = cuts.reduce((s, c) => s + c.frames, 0) * SAMPLES_PER_FRAME;
    const slices = sliceCuts(cuts);
    check(slices.length === 2 && slices.every((s) => s.speed !== undefined), 'only the 2x and 0.5x parts are heard; reversed and frozen parts have no sound', slices);
    const pcm = path.join(dir, 'out.pcm');
    await slicePerson(wav, 1, slices, total, pcm, ctx);
    const b = fs.readFileSync(pcm);
    const got = new Int16Array(b.buffer, b.byteOffset, Math.floor(b.length / 2));
    check(got.length === total, 'the edited sound is exactly as long as the edit', [got.length, total]);
    const sec = (t: number) => Math.round(t * SAMPLE_RATE);
    const f2 = frequency(got, sec(0.1), sec(0.9));
    const fh = frequency(got, sec(4.9), sec(5.7));
    check(Math.abs(f2 - 440) < 6, 'at 2x the 440 Hz tone is still 440 Hz (pitch kept)', Number(f2.toFixed(1)));
    check(Math.abs(fh - 440) < 6, 'at 0.5x the 440 Hz tone is still 440 Hz (pitch kept)', Number(fh.toFixed(1)));
    // Level of the take at t: ffmpeg's sine peaks at 1/8, times (0.1 + 0.2 t) * 2; rms is the peak / sqrt 2.
    const level = (t: number) => (0.125 * (0.1 + 0.2 * t) * 2) / Math.SQRT2;
    const l1 = rms(got, sec(0.7), sec(0.8));
    check(Math.abs(l1 - level(1.5)) < 0.004, 'at 2x, 0.75 s into the edit is heard what was 1.5 s into the take', { got: Number(l1.toFixed(3)), want: Number(level(1.5).toFixed(3)) });
    const l2 = rms(got, sec(5.25), sec(5.35));
    check(Math.abs(l2 - level(2.25)) < 0.004, 'at 0.5x, half way through is heard what was 2.25 s into the take', { got: Number(l2.toFixed(3)), want: Number(level(2.25).toFixed(3)) });
    const quiet = Math.max(rms(got, sec(1.05), sec(3.75)), rms(got, sec(3.85), sec(4.75)), rms(got, sec(5.85), sec(6.75)));
    check(quiet < 0.001, 'reversed parts and the freeze frame are silent', Number(quiet.toFixed(5)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}

main().catch((err) => {
  process.stderr.write(`check crashed: ${(err as Error).stack ?? err}\n`);
  process.exit(1);
});
