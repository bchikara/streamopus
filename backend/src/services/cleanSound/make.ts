import path from 'path';
import { runFfmpeg } from '../export/ffmpegRun';
import { inputOptions } from '../export/planChunks';
import { parseEbur128 } from '../export/planAudio';
import { CLEAN_RATE, cleanFilter, decodeFilter, isStudio, levelGain, type CleanStrength } from './chain';
import { measureGraph, preGain, studioGraph } from './studio';

/**
 * Makes the cleaned copy of one sound file (chain.ts) in two passes, with no
 * large file in between: the first cleans and measures the result, the
 * second cleans again with the level gain and writes the lossless copy and,
 * when asked, the preview copy. RNNoise is deterministic, so both passes see
 * the same sound. Cost: about one minute of one CPU core per hour of sound.
 * Studio sound (studio.ts, `s<amount>` strengths) adds a quick first pass that
 * measures the original for the pre-gain, so it costs about two minutes.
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

/** Runs a graph that ends in `[out]` = ebur128 and answers its loudness. */
async function measure(r: Run, graph: string, from: number, to: number): Promise<{ integrated: number; truePeak: number }> {
  const done = await runFfmpeg([...BASE, '-loglevel', 'info', '-progress', 'pipe:1', ...r.input, '-filter_complex', graph, '-map', '[out]', '-f', 'null', '-'], { ...r.opts, onTime: r.step(from, to) });
  return parseEbur128(done.stderr) ?? { integrated: -120, truePeak: -120 };
}

/** Writes the graph's `[clean]` as the lossless copy and, when asked, the preview copy. */
async function write(m: MakeInput, r: Run, graph: string, from: number): Promise<{ flac: string; m4a?: string }> {
  const flac = path.join(m.outDir, `clean-${m.strength}.flac`);
  const m4a = path.join(m.outDir, `clean-${m.strength}.m4a`);
  const outputs = m.preview
    ? ['-filter_complex', `${graph};[clean]asplit=2[f][p]`,
      '-map', '[f]', '-c:a', 'flac', '-sample_fmt', 's16', '-ar', String(CLEAN_RATE), '-ac', '1', flac,
      '-map', '[p]', '-c:a', 'aac', '-b:a', '96k', '-ar', String(CLEAN_RATE), '-ac', '1', '-movflags', '+faststart', m4a]
    : ['-filter_complex', graph, '-map', '[clean]', '-c:a', 'flac', '-sample_fmt', 's16', '-ar', String(CLEAN_RATE), '-ac', '1', flac];
  await runFfmpeg([...BASE, '-loglevel', 'error', '-progress', 'pipe:1', ...r.input, ...outputs], { ...r.opts, onTime: r.step(from, 1) });
  return { flac, ...(m.preview ? { m4a } : {}) };
}

/** Studio sound (studio.ts): the original's loudness for the pre-gain, the full chain measured for the level, then written. */
async function makeStudioCopy(m: MakeInput, r: Run, modelPath?: string): Promise<MadeCopy> {
  const original = await measure(r, measureGraph(m.leadSec), 0, 0.1);
  const pre = preGain(original.integrated);
  const measured = await measure(r, `${studioGraph(m.leadSec, m.strength, { pre, level: 0 }, { modelPath })};[clean]ebur128=peak=true[out]`, 0.1, 0.55);
  const gainDb = levelGain(measured.integrated, measured.truePeak);
  const files = await write(m, r, studioGraph(m.leadSec, m.strength, { pre, level: gainDb }, { modelPath }), 0.55);
  return { ...files, lufs: measured.integrated, truePeak: measured.truePeak, gainDb: Math.round((pre + gainDb) * 100) / 100 };
}

export async function makeCleanCopy(m: MakeInput, modelPath?: string): Promise<MadeCopy> {
  const r = runOf(m);
  if (isStudio(m.strength)) return makeStudioCopy(m, r, modelPath);
  const measured = await measure(r, `${cleanGraph(m.leadSec, m.strength, 0, modelPath)};[clean]ebur128=peak=true[out]`, 0, 0.45);
  const gainDb = levelGain(measured.integrated, measured.truePeak);
  const files = await write(m, r, cleanGraph(m.leadSec, m.strength, gainDb, modelPath), 0.45);
  return { ...files, lufs: measured.integrated, truePeak: measured.truePeak, gainDb };
}
