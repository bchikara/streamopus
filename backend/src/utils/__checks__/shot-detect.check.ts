// Standalone check for shot detection and the boring finder
// (utils/shotDetect.ts, utils/boringDetect.ts) on footage generated here
// with ffmpeg, decoded with the same arguments the service uses.
//
//   run (from backend/):  npx tsx src/utils/__checks__/shot-detect.check.ts
//
// Clips (320x180, 25 fps, camera grain added, a few seconds each, deleted after):
// - six shots with known hard cuts, two of them framings of the same picture
//   (alike histograms): every cut found within one frame, nothing else;
// - a slow pan and a fast pan over a still picture: no cuts;
// - a crossfade and a fade through black: no cuts (fades are not cuts on purpose);
// - a still with one white flash frame: no cut;
// - talk, 6 s of silence over a still picture, talk: one boring stretch there;
//   the same silence over a slow pan: none.

import { spawn, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { analyse, analyseFps, FrameScorer, shotDecodeArgs, ACTIVITY_PER_SEC, ACTIVITY_SCALE } from '../shotDetect';
import { findBoring, STILL_LEVEL } from '../boringDetect';
import { findSilences } from '../cleanupDetect';
import { PEAK_SAMPLE_RATE, PeakCollector } from '../peaks';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shot-check-'));
const FPS = 25;
const GRAIN = 'noise=alls=12:allf=t';
const ENC = ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-pix_fmt', 'yuv420p'];

function make(name: string, args: string[]): string {
  const out = path.join(dir, name);
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args, out], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ffmpeg ${name}: ${r.stderr}`);
  return out;
}

function decode(file: string): Promise<FrameScorer> {
  return new Promise((resolve, reject) => {
    const scorer = new FrameScorer(analyseFps(FPS));
    const ff = spawn('ffmpeg', shotDecodeArgs(file, analyseFps(FPS)));
    ff.stdout.on('data', (c: Buffer) => scorer.push(c));
    ff.on('close', (code) => (code === 0 ? resolve(scorer) : reject(new Error(`decode ${code}`))));
  });
}

function peaks(file: string): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const col = new PeakCollector();
    const ff = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file, '-vn', '-map', '0:a:0', '-ac', '1', '-ar', String(PEAK_SAMPLE_RATE), '-f', 's16le', 'pipe:1']);
    ff.stdout.on('data', (c: Buffer) => col.push(c));
    ff.on('close', (code) => (code === 0 ? resolve(new Uint8Array(col.finish().bytes)) : reject(new Error(`peaks ${code}`))));
  });
}

const still = make('still.png', ['-f', 'lavfi', '-i', 'testsrc=s=1600x180:d=1', '-frames:v', '1']);
const loop = (sec: number) => ['-loop', '1', '-framerate', String(FPS), '-t', String(sec), '-i', still];

function cutsClip(): string {
  const seg = (src: string) => `${src},trim=duration=2,setpts=PTS-STARTPTS,format=yuv420p`;
  const graph = [
    `testsrc2=s=320x180:r=${FPS}:d=2,format=yuv420p[a]`,
    `[0:v]crop=320:180:200:0,trim=duration=2,setpts=PTS-STARTPTS,format=yuv420p[b]`,
    `[1:v]crop=320:180:340:0,trim=duration=2,setpts=PTS-STARTPTS,format=yuv420p[c]`,
    `${seg(`smptehdbars=s=320x180:r=${FPS}`)}[d]`,
    `${seg(`life=s=320x180:r=${FPS}:mold=10:ratio=0.5:life_color=#e0c080:death_color=#203040`)}[e]`,
    `${seg(`mandelbrot=s=320x180:r=${FPS}`)}[f]`,
    `[a][b][c][d][e][f]concat=n=6:v=1:a=0,${GRAIN}`,
  ].join(';');
  return make('cuts.mp4', [...loop(2), ...loop(2), '-filter_complex', graph, ...ENC]);
}

async function shots(): Promise<void> {
  const want = [2, 4, 6, 8, 10];
  const cuts = analyse(await decode(cutsClip()), FPS).cuts;
  process.stdout.write(`  hard cuts: found ${JSON.stringify(cuts)} (want ${JSON.stringify(want)})\n`);
  check(cuts.length === want.length, 'every hard cut found, nothing else', cuts);
  for (const w of want) check(cuts.some((c) => Math.abs(c - w) <= 1 / FPS + 1e-6), `cut at ${w}s within one frame`, cuts);

  for (const [name, speed] of [['slow pan', 20], ['fast pan', 160]] as const) {
    const file = make(`pan${speed}.mp4`, [...loop(6), '-vf', `crop=320:180:x='t*${speed}':y=0,${GRAIN}`, ...ENC]);
    const s = await decode(file);
    const a = analyse(s, FPS);
    const mean = s.diff.slice(1).reduce((x, y) => x + y, 0) / (s.diff.length - 1);
    process.stdout.write(`  ${name} (${speed} px/s): cuts ${JSON.stringify(a.cuts)}, mean frame change ${mean.toFixed(2)}, least activity ${(Math.min(...a.activity.slice(1, -1)) / ACTIVITY_SCALE).toFixed(2)}\n`);
    check(a.cuts.length === 0, `${name} is not a cut`, a.cuts);
    if (speed === 20) check(Math.min(...a.activity.slice(1, -1)) > STILL_LEVEL, 'the slow pan is not still', Array.from(a.activity));
  }

  const fades = make('fades.mp4', ['-filter_complex', [
    `testsrc2=s=320x180:r=${FPS}:d=3,format=yuv420p[a]`, `smptehdbars=s=320x180:r=${FPS}:d=3,format=yuv420p[b]`, `mandelbrot=s=320x180:r=${FPS},trim=duration=3,format=yuv420p[c]`,
    `[a][b]xfade=transition=fade:duration=1:offset=1.5[ab]`, `[ab][c]xfade=transition=fadeblack:duration=1:offset=3.5,${GRAIN}`,
  ].join(';'), ...ENC]);
  const f = analyse(await decode(fades), FPS);
  process.stdout.write(`  crossfade + fade through black: cuts ${JSON.stringify(f.cuts)}\n`);
  check(f.cuts.length === 0, 'fades are not cuts', f.cuts);

  const flash = make('flash.mp4', [...loop(3), '-vf', `crop=320:180:0:0,drawbox=enable='eq(n,37)':color=white:t=fill,${GRAIN}`, ...ENC]);
  const fl = analyse(await decode(flash), FPS);
  check(fl.cuts.length === 0, 'a one-frame flash is not a cut', fl.cuts);
  const stillMax = Math.max(...fl.activity.filter((_, i) => Math.abs(i / ACTIVITY_PER_SEC - 37 / FPS) > 0.5));
  process.stdout.write(`  still with grain: activity up to ${(stillMax / ACTIVITY_SCALE).toFixed(2)} (still level ${(STILL_LEVEL / ACTIVITY_SCALE).toFixed(2)})\n`);
  check(stillMax <= STILL_LEVEL, 'a still picture with grain counts as still', stillMax);
}

/** Talk 0-3 s, silence 3-9 s, talk 9-12 s; the picture in the silence is a still or a slow pan. */
async function boring(pan: boolean): Promise<void> {
  const tone = "aevalsrc='0.3*sin(2*PI*220*t)*(lt(t,3)+gte(t,9))+0.0005*(random(0)-0.5)':s=48000:d=12";
  const middle = pan ? `crop=320:180:x='t*20':y=0` : 'crop=320:180:0:0';
  const graph = [
    `testsrc2=s=320x180:r=${FPS}:d=3,format=yuv420p[a]`,
    `[0:v]${middle},trim=duration=6,setpts=PTS-STARTPTS,format=yuv420p[b]`,
    `testsrc2=s=320x180:r=${FPS}:d=3,format=yuv420p[c]`,
    `[a][b][c]concat=n=3:v=1:a=0,${GRAIN}[v]`,
  ].join(';');
  const file = make(pan ? 'talk-pan.mp4' : 'talk-still.mp4', [...loop(6), '-f', 'lavfi', '-i', tone, '-filter_complex', graph, '-map', '[v]', '-map', '1:a', ...ENC, '-c:a', 'aac', '-shortest']);
  const [p, s] = await Promise.all([peaks(file), decode(file)]);
  const a = analyse(s, FPS);
  const duration = 12;
  const quiet = findSilences([p], [], { minSilence: 4, keep: 0, duration });
  const found = findBoring(quiet, [a.activity], { minBoring: 4, keep: 0, duration });
  process.stdout.write(`  silence over ${pan ? 'a slow pan' : 'a still'}: quiet ${JSON.stringify(quiet.map((q) => [q.start, q.end]))}, boring ${JSON.stringify(found.map((b) => [b.start, b.end]))}\n`);
  if (pan) { check(found.length === 0, 'silence over a moving picture is not boring', found); return; }
  check(found.length === 1, 'one boring stretch', found);
  check(found[0] && found[0].start >= 2.9 && found[0].start <= 3.6 && found[0].end >= 8.4 && found[0].end <= 9.1, 'it covers the still silence', found[0]);
  const kept = findBoring(quiet, [a.activity], { minBoring: 4, keep: 1, duration });
  check(kept[0] && Math.abs(kept[0].cutEnd - kept[0].cutStart - (kept[0].end - kept[0].start - 1)) < 0.002, 'shorten leaves one second', kept[0]);
  check(findBoring(quiet, [], { minBoring: 4, duration }).length === 0, 'no picture: nothing to call boring');
  check(findBoring(quiet, [a.activity], { minBoring: 7, duration }).length === 0, 'shorter than the minimum: not listed');
}

async function main(): Promise<void> {
  try {
    await shots();
    await boring(false);
    await boring(true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  process.stdout.write(`shot-detect: ${pass} passed, ${fail} failed\n`);
  if (fail > 0) process.exit(1);
}

void main().catch((error: Error) => { process.stdout.write(`shot-detect crashed: ${error.message}\n`); fs.rmSync(dir, { recursive: true, force: true }); process.exit(1); });
