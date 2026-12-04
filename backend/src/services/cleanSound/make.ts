import fs from 'fs';
import path from 'path';
import { runFfmpeg } from '../export/ffmpegRun';
import { inputOptions } from '../export/planChunks';
import { parseEbur128 } from '../export/planAudio';
import { CLEAN_RATE, cleanFilter, decodeFilter, isStudio, levelGain, type CleanStrength } from './chain';
import { measureGraph, preGain, studioGraph } from './studio';

/**
 * Makes the cleaned copy of one sound file (chain.ts) in two passes: the first
 * cleans, measures the result and keeps it as a float WAV next to the copy;
 * the second gives that file the level gain and writes the lossless copy and,
 * when asked, the preview copy. The cleaning runs once, so the level is always
 * set on the very sound that is written.
 *
 * It used to clean twice (measure, then clean again with the gain) on the
 * belief that RNNoise gives the same sound every time. ffmpeg's arnndn did
 * not until the fixes of 2026-07/10 ("pad the DCT input buffers to the read
 * length", "zero the GRU input vectors before filling them", in every release
 * branch from 6.1): it read a few floats past its arrays, so its output
 * depended on what was left there, and two runs could differ (Ubuntu 24.04's
 * 6.1.1-3ubuntu5 gives one of two results per process). When the two passes
 * differed the copy landed 3 dB off the level and kept more noise; checked by
 * __checks__/studio-chain.check.ts, which also fails on an ffmpeg with the bug.
 *
 * Cost: about one minute of one CPU core per hour of sound, and the float WAV
 * (about 700 MB per hour) while the copy is written. Studio sound (studio.ts,
 * `s<amount>` strengths) adds a quick first pass that measures the original
 * for the pre-gain.
 */

export interface MakeInput {
  /** Local path or a storage link. */
  input: string;
  /** How long after the start of the file its sound starts (services/export/ffmpegRun.ts probeMedia). */
  leadSec: number;
  durationSec: number;
  strength: CleanStrength;
  /** Folder for the finished files. */
  outDir: string;
  /** Also write the AAC copy the editor's preview plays. */
  preview: boolean;
  signal: AbortSignal;
  /** ffmpeg processes are listed here so a later worker can stop leftovers. */
  workDir?: string;
  onProgress?: (fraction: number) => void;
}
export interface MadeCopy { flac: string; m4a?: string; lufs: number; truePeak: number; gainDb: number }

const BASE = ['-hide_banner', '-nostdin', '-nostats', '-y'];

/** The graph from the file's first sound stream to `[clean]`, with an optional gain. */
export function cleanGraph(leadSec: number, strength: CleanStrength, gainDb = 0, modelPath?: string): string {
  const gain = gainDb !== 0 ? `,volume=${gainDb.toFixed(2)}dB` : '';
  return `[0:a:0]${decodeFilter(leadSec)},${cleanFilter(strength, modelPath)}${gain}[clean]`;
}

type Step = (from: number, to: number) => (sec: number) => void;
interface Run { input: string[]; opts: { signal: AbortSignal; workDir?: string }; step: Step }

function runOf(m: MakeInput): Run {
  const seconds = Math.max(1, m.durationSec);
  return {
    input: [...inputOptions(m.input), '-i', m.input],
    opts: { signal: m.signal, ...(m.workDir ? { workDir: m.workDir } : {}) },
    step: (from, to) => (sec) => m.onProgress?.(from + (to - from) * Math.min(1, sec / seconds)),
  };
}

interface Loudness { integrated: number; truePeak: number }
const loudnessOf = (stderr: string): Loudness => parseEbur128(stderr) ?? { integrated: -120, truePeak: -120 };

/** Runs a graph that ends in `[out]` = ebur128 and answers its loudness. */
async function measure(r: Run, graph: string, from: number, to: number): Promise<Loudness> {
  const done = await runFfmpeg([...BASE, '-loglevel', 'info', '-progress', 'pipe:1', ...r.input, '-filter_complex', graph, '-map', '[out]', '-f', 'null', '-'], { ...r.opts, onTime: r.step(from, to) });
  return loudnessOf(done.stderr);
}

/** The unlevelled float WAV between the two passes, in the job's own folder; makeCleanCopy removes it on every path. */
const rawOf = (m: MakeInput): string => path.join(m.outDir, `clean-${m.strength}.raw.wav`);

/** Cleans once: the graph's `[clean]` is measured and kept, unlevelled, as a float WAV (the input of `write`). */
async function clean(m: MakeInput, r: Run, graph: string, from: number, to: number): Promise<Loudness & { raw: string }> {
  const raw = rawOf(m);
  const done = await runFfmpeg([...BASE, '-loglevel', 'info', '-progress', 'pipe:1', ...r.input,
    '-filter_complex', `${graph};[clean]asplit=2[keep][level];[level]ebur128=peak=true[out]`,
    '-map', '[keep]', '-c:a', 'pcm_f32le', '-rf64', 'auto', raw, '-map', '[out]', '-f', 'null', '-'], { ...r.opts, onTime: r.step(from, to) });
  return { ...loudnessOf(done.stderr), raw };
}

/** Writes the cleaned sound with the level gain as the lossless copy and, when asked, the preview copy. */
async function write(m: MakeInput, r: Run, raw: string, gainDb: number, from: number): Promise<{ flac: string; m4a?: string }> {
  const flac = path.join(m.outDir, `clean-${m.strength}.flac`);
  const m4a = path.join(m.outDir, `clean-${m.strength}.m4a`);
  const graph = `[0:a:0]${gainDb !== 0 ? `volume=${gainDb.toFixed(2)}dB` : 'anull'}[clean]`;
  const outputs = m.preview
    ? ['-filter_complex', `${graph};[clean]asplit=2[f][p]`,
      '-map', '[f]', '-c:a', 'flac', '-sample_fmt', 's16', '-ar', String(CLEAN_RATE), '-ac', '1', flac,
      '-map', '[p]', '-c:a', 'aac', '-b:a', '96k', '-ar', String(CLEAN_RATE), '-ac', '1', '-movflags', '+faststart', m4a]
    : ['-filter_complex', graph, '-map', '[clean]', '-c:a', 'flac', '-sample_fmt', 's16', '-ar', String(CLEAN_RATE), '-ac', '1', flac];
  await runFfmpeg([...BASE, '-loglevel', 'error', '-progress', 'pipe:1', '-i', raw, ...outputs], { ...r.opts, onTime: r.step(from, 1) });
  return { flac, ...(m.preview ? { m4a } : {}) };
}

/** Studio sound (studio.ts): the original's loudness for the pre-gain, the full chain measured for the level, then written. */
async function makeStudioCopy(m: MakeInput, r: Run, modelPath?: string): Promise<MadeCopy> {
  const original = await measure(r, measureGraph(m.leadSec), 0, 0.1);
  const pre = preGain(original.integrated);
  const measured = await clean(m, r, studioGraph(m.leadSec, m.strength, { pre, level: 0 }, { modelPath }), 0.1, 0.85);
  const gainDb = levelGain(measured.integrated, measured.truePeak);
  const files = await write(m, r, measured.raw, gainDb, 0.85);
  return { ...files, lufs: measured.integrated, truePeak: measured.truePeak, gainDb: Math.round((pre + gainDb) * 100) / 100 };
}

/** The cleaned copy; the float WAV between the passes is removed whether it succeeds, fails or is cancelled. */
export async function makeCleanCopy(m: MakeInput, modelPath?: string): Promise<MadeCopy> {
  try {
    return await makeCopy(m, modelPath);
  } finally {
    fs.rmSync(rawOf(m), { force: true });
  }
}

async function makeCopy(m: MakeInput, modelPath?: string): Promise<MadeCopy> {
  const r = runOf(m);
  if (isStudio(m.strength)) return makeStudioCopy(m, r, modelPath);
  const measured = await clean(m, r, cleanGraph(m.leadSec, m.strength, 0, modelPath), 0, 0.85);
  const gainDb = levelGain(measured.integrated, measured.truePeak);
  const files = await write(m, r, measured.raw, gainDb, 0.85);
  return { ...files, lufs: measured.integrated, truePeak: measured.truePeak, gainDb };
}
