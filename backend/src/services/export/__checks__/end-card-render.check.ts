// The "Made with Cue" end card with real ffmpeg (gap-growth-loops): a picture chunk in each codec,
// the card added as one more chunk, the sound padded, joined by copy and checked like any export
// (every frame there, the sound exactly as long as the picture).
//
//   run (from backend/):  npx tsx src/services/export/__checks__/end-card-render.check.ts
//
// Needs ffmpeg; nothing else running.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runFfmpeg } from '../ffmpegRun';
import { addEndCard, endCardFrames } from '../endCard';
import { assertVideo, joinVideo } from '../renderVideo';
import { containerArgs, containerOf, encoderFor, videoCodecArgs, type Codec } from '../codecs';
import { audioEncodeArgs } from '../planAudio';

let failed = 0;
const t = (name: string, ok: boolean, detail: unknown = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${ok ? '' : `  ${JSON.stringify(detail)}`}\n`);
};

const FPS = 30;
const canvas = { w: 640, h: 360 };
const SEC = 3;

async function one(codec: Codec, dir: string): Promise<void> {
  const ctx = { signal: new AbortController().signal, workDir: dir };
  const enc = encoderFor(codec);
  const chunk = path.join(dir, `v_00000.${containerOf(codec)}`);
  await runFfmpeg(['-hide_banner', '-nostdin', '-loglevel', 'error', '-nostats', '-progress', 'pipe:1', '-y', '-f', 'lavfi', '-i', `testsrc=s=${canvas.w}x${canvas.h}:r=${FPS}`,
    '-an', ...videoCodecArgs(enc, FPS), '-r', String(FPS), '-fps_mode', 'cfr', '-frames:v', String(SEC * FPS), ...containerArgs(containerOf(codec)), chunk], ctx);
  const mix = path.join(dir, 'mix.m4a');
  await runFfmpeg(['-hide_banner', '-nostdin', '-loglevel', 'error', '-nostats', '-progress', 'pipe:1', '-y', '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${SEC}`, ...audioEncodeArgs('m4a'), mix], ctx);
  const card = await addEndCard({ canvas, fps: FPS, encoder: enc, site: 'app.cue.test', audioPath: mix, pictureFrames: SEC * FPS }, ctx);
  const out = path.join(dir, `export.${containerOf(codec)}`);
  await joinVideo([{ path: chunk, frames: SEC * FPS }, card.part], card.audioPath, out, ctx, undefined, FPS, codec);
  try {
    const checked = await assertVideo(out, SEC * FPS + endCardFrames(FPS), canvas, true, FPS);
    t(`${codec}: picture + 2 s card, sound padded to match`, checked.frames === SEC * FPS + 60 && Math.abs(checked.durationSec - (SEC + 2)) < 0.05, checked);
  } catch (e) {
    t(`${codec}: picture + 2 s card, sound padded to match`, false, (e as Error).message);
  }
}

async function main(): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-endcard-'));
  try {
    for (const codec of ['h264', 'hevc', 'prores', 'vp9'] as Codec[]) {
      const sub = path.join(dir, codec);
      fs.mkdirSync(sub);
      await one(codec, sub);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nALL PASS\n');
  process.exit(failed ? 1 : 0);
}

void main();
