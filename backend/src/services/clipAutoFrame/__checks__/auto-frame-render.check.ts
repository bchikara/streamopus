// Real render check for Auto-frame faces, through ffmpeg.
//
//   run (from backend/):  npx tsx src/services/clipAutoFrame/__checks__/auto-frame-render.check.ts
//
// Generates a 16:9 1280x720 take: a dark background and a skin-coloured "face" that sits on the
// left, moves across between 3 s and 4 s, and sits on the right. Finds it with the real sampler
// (the Node skin fallback, and the full chain that tries YuNet first), makes the auto-frame keys,
// and cuts 9:16 in one pass with them. The middle of the vertical picture must be the face both
// before and after the move (the crop followed it), while a plain centred crop shows background.
// Also: the file keeps its size and length, and a cut starting mid-take uses clip time.

import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { renderClip } from '../../clipRenderService';
import { sampleWindow, skinWindow } from '../sampler';
import { autoFrameKeys, clipFrameKeys, frameWindow } from '../../../utils/autoFrame';
import type { SubjectSample } from '../../../utils/keepInFrame';

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, detail: unknown = ''): void => {
  if (cond) { pass++; process.stdout.write(`  PASS ${name}\n`); }
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== '' ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
};

try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); } catch { process.stdout.write('SKIP: ffmpeg not on PATH\n'); process.exit(0); }

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-frame-check-'));
const SRC_W = 1280, SRC_H = 720, LENGTH = 10;
const source = path.join(work, 'moving-face.mp4');
const SKIN = [224, 172, 140];
execFileSync('ffmpeg', [
  '-hide_banner', '-loglevel', 'error', '-y',
  '-f', 'lavfi', '-i', `color=c=0x1E2A3A:size=${SRC_W}x${SRC_H}:rate=30:duration=${LENGTH}`,
  '-f', 'lavfi', '-i', `color=c=0xE0AC8C:size=120x170:rate=30:duration=${LENGTH}`,
  '-f', 'lavfi', '-i', `sine=frequency=330:duration=${LENGTH}`,
  '-filter_complex', "[0:v][1:v]overlay=x='if(lt(t,3),200,if(lt(t,4),200+(t-3)*760,960))':y=220[v]",
  '-map', '[v]', '-map', '2:a', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', source,
]);

/** Average colour of a 40x40 square around (x, y) of a frame at `sec`. */
const colourAt = (file: string, sec: number, x: number, y: number): number[] => {
  const raw = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', String(sec), '-i', file, '-frames:v', '1', '-vf', `crop=40:40:${Math.round(x - 20)}:${Math.round(y - 20)},scale=1:1`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
  return [raw[0], raw[1], raw[2]];
};
const middle = (file: string, sec: number, w: number, h: number): number[] => colourAt(file, sec, w / 2, h / 2);
const isFace = (c: number[]): boolean => c.every((v, i) => Math.abs(v - SKIN[i]) < 30);
const toSamples = (s: Array<[number, Array<[number, number, number, number]>, [number, number] | null]>): SubjectSample[] =>
  s.map(([t, faces, m]) => ({ t, faces, ...(m ? { motion: m } : {}) }));

async function main(): Promise<void> {
  process.stdout.write('\n1. the skin fallback finds the face and where it goes\n');
  const raw = await skinWindow({ input: source, startSec: 0, endSec: LENGTH, width: SRC_W, height: SRC_H });
  const samples = toSamples(raw);
  ok('about 4 samples a second', Math.abs(samples.length - LENGTH * 4) <= 2, samples.length);
  ok('a face in almost every sample', samples.filter((s) => s.faces.length === 1).length >= samples.length * 0.9, samples.filter((s) => s.faces.length !== 1).slice(0, 3));
  const early = samples.find((s) => s.t >= 1)?.faces[0];
  const late = samples.find((s) => s.t >= 8)?.faces[0];
  ok('found on the left early', Boolean(early) && Math.abs((early as number[])[0] - 260 / SRC_W) < 0.02, early);
  ok('found on the right late', Boolean(late) && Math.abs((late as number[])[0] - 1020 / SRC_W) < 0.02, late);

  process.stdout.write('\n2. the full chain (YuNet first when it can run) still frames the face\n');
  const chain = await sampleWindow({ input: source, startSec: 0, endSec: LENGTH, width: SRC_W, height: SRC_H });
  ok(`finds it (engine: ${chain.engine})`, chain.samples.some((s) => s[1].length > 0), chain.engine);

  process.stdout.write('\n3. the 9:16 cut follows the face in one pass\n');
  const keys = clipFrameKeys(autoFrameKeys(samples, frameWindow(SRC_W, SRC_H, 9, 16)), 0, LENGTH);
  ok('keys start and end with the clip', keys[0][0] === 0 && keys[keys.length - 1][0] === LENGTH, keys);
  ok('few keys (still zone and reduction)', keys.length < 25, keys.length);
  const out = await renderClip({ sourcePath: source, startSec: 0, endSec: LENGTH, aspect: '9:16', frameKeys: keys });
  const meta = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height', '-of', 'json', out.outputPath]).toString()) as { format: { duration: string }; streams: Array<{ codec_type: string; width?: number; height?: number }> };
  const v = meta.streams.find((s) => s.codec_type === 'video');
  ok('is 1080x1920', v?.width === 1080 && v?.height === 1920, v);
  ok('lasts the cut', Math.abs(parseFloat(meta.format.duration) - LENGTH) < 0.2, meta.format.duration);
  const before = middle(out.outputPath, 1.5, 1080, 1920);
  const after = middle(out.outputPath, 8.5, 1080, 1920);
  ok('the face is in the middle before the move', isFace(before), before);
  ok('the face is in the middle after the move', isFace(after), after);
  const plain = await renderClip({ sourcePath: source, startSec: 0, endSec: LENGTH, aspect: '9:16' });
  ok('a plain centred crop misses it (so the follow is real)', !isFace(middle(plain.outputPath, 1.5, 1080, 1920)) && !isFace(middle(plain.outputPath, 8.5, 1080, 1920)));

  process.stdout.write('\n4. a cut from mid-take uses clip time\n');
  const midKeys = clipFrameKeys(autoFrameKeys(samples, frameWindow(SRC_W, SRC_H, 9, 16)), 2, 9);
  const cut = await renderClip({ sourcePath: source, startSec: 2, endSec: 9, aspect: '9:16', frameKeys: midKeys });
  ok('face in the middle at clip 0.5 s (take 2.5 s)', isFace(middle(cut.outputPath, 0.5, 1080, 1920)));
  ok('face in the middle at clip 6 s (take 8 s)', isFace(middle(cut.outputPath, 6, 1080, 1920)));

  process.stdout.write('\n5. 1:1 keeps a face near the edge in frame\n');
  // The 720-wide square cannot centre a face this close to the edge: it goes flush left, then flush right
  // (x 0 then 560 of the take, scaled 1.5x). A plain centred square (x 280) cuts the early face off.
  const sq = clipFrameKeys(autoFrameKeys(samples, frameWindow(SRC_W, SRC_H, 1, 1)), 0, LENGTH);
  const square = await renderClip({ sourcePath: source, startSec: 0, endSec: LENGTH, aspect: '1:1', frameKeys: sq });
  const faceY = (220 + 85) * 1.5;
  ok('flush left early: the face is in frame', isFace(colourAt(square.outputPath, 1.5, 260 * 1.5, faceY)), colourAt(square.outputPath, 1.5, 260 * 1.5, faceY));
  ok('flush right late: the face is in frame', isFace(colourAt(square.outputPath, 8.5, (1020 - 560) * 1.5, faceY)), colourAt(square.outputPath, 8.5, (1020 - 560) * 1.5, faceY));

  for (const f of [out.outputPath, plain.outputPath, cut.outputPath, square.outputPath]) fs.rmSync(f, { force: true });
}

main()
  .catch((error: Error) => { fail++; process.stdout.write(`  FAIL threw — ${error.message}\n`); })
  .finally(() => {
    fs.rmSync(work, { recursive: true, force: true });
    process.stdout.write(`${fail === 0 ? 'ALL PASS' : 'FAILURES'} — ${pass} passed, ${fail} failed\n`);
    process.exit(fail === 0 ? 0 : 1);
  });
