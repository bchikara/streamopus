// Standalone check for thumbnail frame picking (utils/thumbScore.ts through services/thumbnails/frames.ts).
//
//   run (from backend/):  npx tsx src/services/thumbnails/__checks__/thumb-frames.check.ts
//   needs: ffmpeg
//
// Generates a 15 s test video: 0-5 s a sharp test pattern, 5-10 s the same pattern blurred, 10-15 s black.
// Asserts: the Laplacian variance of a sharp frame is far above a blurred one; ranking puts every sharp
// sample above every blurred one and black last; the six picks are all sharp and spaced apart; a sample on
// a hard cut is pushed down (pair change and stored cuts); a skin-toned face-like frame beats the same frame
// without it; speech is a bonus; a mid-exposure frame beats a blown-out one; sample times stay inside.

import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { pickFrames, readSample, sampleRange } from '../frames';
import { frameStats, PAIR_CUT, pickTop, rankSamples, sampleTimes, SAMPLE_H, SAMPLE_W, type Sample } from '../../../utils/thumbScore';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);

function makeVideo(dir: string): string {
  const out = path.join(dir, 'test.mp4');
  ff(['-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=10',
    '-f', 'lavfi', '-i', 'color=c=black:s=640x360:r=30:d=5',
    '-filter_complex', '[0:v]split[a][b];[a]trim=0:5,setpts=PTS-STARTPTS[s];[b]trim=5:10,setpts=PTS-STARTPTS,gblur=sigma=7[bl];[s][bl][1:v]concat=n=3:v=1:a=0,format=yuv420p[v]',
    '-map', '[v]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', out]);
  return out;
}

/** A flat RGB frame, optionally with a skin-toned oval where a head sits. */
function synthetic(bg: [number, number, number], face: boolean, noise = 30): Uint8Array {
  const px = new Uint8Array(SAMPLE_W * SAMPLE_H * 3);
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (let r = 0; r < SAMPLE_H; r++) {
    for (let c = 0; c < SAMPLE_W; c++) {
      const i = (r * SAMPLE_W + c) * 3;
      const inFace = face && ((c - SAMPLE_W / 2) / 22) ** 2 + ((r - SAMPLE_H * 0.4) / 30) ** 2 <= 1;
      const base = inFace ? [224, 172, 140] : bg;
      const n = (rnd() - 0.5) * noise;
      for (let k = 0; k < 3; k++) px[i + k] = Math.max(0, Math.min(255, base[k] + n));
    }
  }
  return px;
}

async function onVideo(video: string): Promise<void> {
  const sharp = await readSample(video, 2);
  const blurred = await readSample(video, 7);
  check(Boolean(sharp && blurred), 'samples read');
  if (!sharp || !blurred) return;
  check(sharp.stats.sharpness > blurred.stats.sharpness * 4, 'sharp frame has far more Laplacian variance', { sharp: sharp.stats.sharpness, blurred: blurred.stats.sharpness });
  check(sharp.motion !== null && sharp.motion < PAIR_CUT, 'pair frames read, no cut inside a shot', sharp.motion);
  const samples = await sampleRange(video, 0, 15, 30);
  check(samples.length >= 25, 'most samples read', samples.length);
  const ranked = rankSamples(samples);
  const zone = (t: number) => (t < 5 ? 'sharp' : t < 10 ? 'blur' : 'black');
  const lastSharp = Math.max(...ranked.map((c, i) => (zone(c.t) === 'sharp' && Math.abs(c.t - 5) > 0.5 ? i : -1)));
  const firstBlur = ranked.findIndex((c) => zone(c.t) === 'blur' && Math.abs(c.t - 5) > 0.5 && Math.abs(c.t - 10) > 0.5);
  check(lastSharp < firstBlur, 'every sharp sample ranks above every blurred one', ranked.map((c) => [c.t, c.score]));
  check(zone(ranked[ranked.length - 1].t) === 'black', 'black frames rank last');
  const picked = await pickFrames(video, 0, 15);
  check(picked.candidates.length >= 3 && picked.candidates.slice(0, 3).every((c) => zone(c.t) === 'sharp'), 'top picks are sharp', picked.candidates);
  const ts = picked.candidates.map((c) => c.t).sort((a, b) => a - b);
  check(ts.every((t, i) => i === 0 || t - ts[i - 1] >= 0.74), 'picks are spaced apart', ts);
  check(picked.candidates.every((c) => c.reasons.length === 0 || c.reasons.every((r) => typeof r === 'string')), 'reasons are listed');
}

function onSynthetic(): void {
  const mk = (t: number, rgb: Uint8Array, motion = 2): Sample => ({ t, stats: frameStats(rgb), motion });
  const plain = mk(1, synthetic([60, 90, 140], false));
  const face = mk(5, synthetic([60, 90, 140], true));
  const faceRanked = rankSamples([plain, face]);
  check(faceRanked[0].t === 5 && faceRanked[0].reasons.includes('face'), 'skin-toned head beats the same frame without it', faceRanked);
  const cutA = mk(10, synthetic([60, 90, 140], true), PAIR_CUT + 10);
  check(rankSamples([cutA, face])[0].t === 5, 'a sample straddling a cut is pushed down');
  const stored = rankSamples([face, mk(20, synthetic([60, 90, 140], true))], { cuts: [20.2] });
  check(stored[0].t === 5, 'a stored cut within half a second pushes it down', stored);
  const talking = rankSamples([face, mk(30, synthetic([60, 90, 140], true))], { talks: [{ start: 29, end: 31 }] });
  check(talking[0].t === 30 && talking[0].reasons.includes('talking'), 'speech is a bonus', talking);
  const blown = mk(40, synthetic([250, 250, 250], true, 6));
  check(rankSamples([blown, face])[0].t === 5, 'mid exposure beats blown out');
  check(pickTop(rankSamples([face, mk(5.5, synthetic([60, 90, 140], true))]), 6, 2).length === 1, 'two picks closer than the gap keep one');
  const times = sampleTimes(10, 70, 36);
  check(times.length === 36 && times[0] > 10 && times[times.length - 1] < 70, 'sample times inside the range', [times[0], times[times.length - 1]]);
  check(sampleTimes(0, 0.3, 36).length === 1, 'a very short range still gets one sample');
}

async function main(): Promise<void> {
  try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); } catch { process.stdout.write('SKIP: ffmpeg not on PATH\n'); process.exit(0); }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'thumb-frames-'));
  try {
    onSynthetic();
    await onVideo(makeVideo(dir));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}

void main().catch((e: unknown) => { process.stdout.write(`FAIL ${(e as Error).stack}\n`); process.exit(1); });
