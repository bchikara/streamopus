import { execFile } from 'child_process';
import { ffArgs } from '../../utils/ffmpegInput';
import {
  PAIR_GAP_SEC, SAMPLE_H, SAMPLE_W, isDarkFrame, pickTop, posterTimes, rankSamples, sampleFrom, sampleTimes,
  type Candidate, type Sample, type ScoreContext,
} from '../../utils/thumbScore';

/**
 * Reads frames for thumbnails with ffmpeg (scoring is pure, utils/thumbScore.ts).
 * Each sample seeks straight to its time (input seeking, so a two-hour take
 * costs the same as a short one) and decodes two small frames a fifth of a
 * second apart. Inputs are local paths or signed storage links; ffmpeg reads
 * only the bytes around each seek point.
 */

export const SAMPLE_COUNT = 36;
const PARALLEL = 4;
const FRAME_TIMEOUT_MS = 25_000;

function ffmpegBuffer(args: string[], timeout = FRAME_TIMEOUT_MS): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile('ffmpeg', ffArgs('ffmpeg', args), { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024, timeout }, (error, stdout, stderr) => {
      if (error) reject(new Error(String(stderr ?? '').trim().slice(-400) || error.message));
      else resolve(stdout);
    });
  });
}

/** Two small RGB frames from `t` (one at the very end of a file). */
export async function readSample(input: string, t: number): Promise<Sample | null> {
  const raw = await ffmpegBuffer([
    '-hide_banner', '-loglevel', 'error', '-ss', t.toFixed(3), '-i', input, '-an', '-frames:v', '2',
    '-vf', `fps=${Math.round(1 / PAIR_GAP_SEC)},scale=${SAMPLE_W}:${SAMPLE_H}:flags=area`,
    '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1',
  ]);
  return sampleFrom(t, new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength));
}

/** One still picture (a stored JPEG poster) as one small sample: no fps filter, which gives a lone image no frame. */
export async function readStill(input: string): Promise<Sample | null> {
  const raw = await ffmpegBuffer([
    '-hide_banner', '-loglevel', 'error', '-i', input, '-frames:v', '1',
    '-vf', `scale=${SAMPLE_W}:${SAMPLE_H}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1',
  ]);
  return sampleFrom(0, new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength));
}

/** Runs `fn` over `items`, `limit` at a time, in order. */
async function mapLimited<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** Samples across [startSec, endSec); a sample ffmpeg cannot read is skipped. */
export async function sampleRange(input: string, startSec: number, endSec: number, count = SAMPLE_COUNT): Promise<Sample[]> {
  const times = sampleTimes(startSec, endSec, count);
  const read = await mapLimited(times, PARALLEL, (t) => readSample(input, t).catch(() => null));
  return read.filter((s): s is Sample => s !== null);
}

export interface Picked { candidates: Candidate[]; sampled: number }

/** The six best frames of a range, at least a few seconds apart. */
export async function pickFrames(input: string, startSec: number, endSec: number, ctx: ScoreContext = {}): Promise<Picked> {
  const samples = await sampleRange(input, startSec, endSec);
  const gap = Math.max(1, Math.min(8, (endSec - startSec) / 20));
  return { candidates: pickTop(rankSamples(samples, ctx), 6, gap), sampled: samples.length };
}

/** A take's poster time: the first of `posterTimes` whose frame is not black, else the brightest tried, else 0 (thumbnails/posterFrame.ts). */
export async function pickPosterTime(input: string, durationSec: number): Promise<number> {
  let best: { t: number; b: number } | null = null;
  for (const t of posterTimes(durationSec)) {
    const s = await readSample(input, t).catch(() => null);
    if (!s) continue;
    if (!isDarkFrame(s.stats)) return t;
    if (!best || s.stats.brightness > best.b) best = { t, b: s.stats.brightness };
  }
  return best?.t ?? 0;
}

/** One full-size frame as PNG (for drawing) to a file. */
export async function grabFrame(input: string, t: number, outPath: string): Promise<void> {
  await ffmpegBuffer(['-hide_banner', '-loglevel', 'error', '-y', '-ss', t.toFixed(3), '-i', input, '-an', '-frames:v', '1', outPath]);
}

/** One frame as a small JPEG for the picker and the scrubber. */
export async function framePreview(input: string, t: number, width = 480): Promise<Buffer> {
  const jpg = await ffmpegBuffer([
    '-hide_banner', '-loglevel', 'error', '-ss', t.toFixed(3), '-i', input, '-an', '-frames:v', '1',
    '-vf', `scale=${width}:-2`, '-q:v', '5', '-f', 'image2', '-c:v', 'mjpeg', 'pipe:1',
  ]);
  if (!jpg.length) throw new Error('No frame at that time');
  return jpg;
}

export { ffmpegBuffer };
