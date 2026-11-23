import fs from 'fs';
import { logger } from '../../utils/logger';
import { runFfmpeg, startFfmpeg } from './ffmpegRun';
import {
  audioEncodeArgs, crossfadeGains, CUT_FADE_SAMPLES, gainLimitFilter, limiterFilter, measureFilter, mixGraph, parseEbur128, pcmInputArgs,
  TRUE_PEAK_DB, type AudioFormat, type PlannedSound, type SliceCut,
} from './planAudio';
import { inputOptions } from './planChunks';
import { SAMPLE_RATE } from './planTimeline';

/**
 * The sound of an export.
 *
 * Step 1, per person: their file is decoded once, start to end, and the kept
 * stretches are written straight to their place in a raw file as long as the
 * edit (`slicePerson`). Positions are counted in samples from the start of
 * the file, so a cut is sample-exact, reordered clips cost nothing, and
 * nothing depends on how well a format seeks (MP3 and MediaRecorder WebM seek
 * badly). Where two stretches meet, the sound before the cut is crossfaded
 * into the sound after it over 8 ms (the editor's preview does the same), so
 * a cut inside a word does not click. Nothing moves: the join stays on its
 * sample.
 *
 * Step 2: the people and the added sounds are mixed and brought to the
 * loudness target: the mix is measured, one gain is applied to all of it with
 * a true-peak limiter after it, and the finished file is measured again; when
 * the limiter took the result off the target, the gain is corrected and the
 * pass is run again. The peak ceiling always wins over the loudness target
 * (EBU R128 s1 and the podcast platforms' delivery notes say the same for
 * short and very dynamic material): the file never goes over -1 dBTP and the
 * limiter is never pushed past MAX_LIMITING_DB, so a recording whose peaks
 * stand far above its level comes out as loud as it cleanly can and is
 * reported as not having reached the target.
 */

export interface AudioContext { signal: AbortSignal; workDir: string }
/** What the finished file measures. `reached` is false when it is quieter than the target because going louder would have distorted it. */
export interface Loudness { target: number; integrated: number; truePeak: number; reached: boolean }

const BYTES = 2;
const H = CUT_FADE_SAMPLES;
/** The result may sit this far from the target before it is corrected again. */
const LOUDNESS_TOLERANCE = 0.3;
/** A result this near the target counts as on target (the tolerance EBU R128 allows a finished programme). */
const REACHED_WITHIN = 0.5;
/**
 * The most the limiter may be asked to take off the loudest peak. Up to here a
 * look-ahead limiter only catches the tops of consonants and laughs; pushed
 * further it starts to flatten and pump the voice, which is distortion bought
 * for a number. Short or very dynamic sound that would need more is left
 * quieter than the target, and the export says so (`reached: false`).
 */
const MAX_LIMITING_DB = 6;
const MAX_PASSES = 6;

/** The sound just outside a kept stretch: the 4 ms before it starts and the 4 ms after it ends, which a crossfade plays through. */
interface Edges { head: Buffer; tail: Buffer }

async function writeAt(fd: fs.promises.FileHandle, data: Buffer, position: number): Promise<void> {
  let written = 0;
  while (written < data.length) {
    const { bytesWritten } = await fd.write(data, written, data.length - written, position + written);
    written += bytesWritten;
  }
}

/** The part of `data` (which starts at byte `position` of the decoded sound) inside [from, to), with where it starts inside that range. */
function overlap(data: Buffer, position: number, from: number, to: number): { part: Buffer; offset: number } | null {
  const a = Math.max(position, from);
  const b = Math.min(position + data.length, to);
  return b > a ? { part: data.subarray(a - position, b - position), offset: a - from } : null;
}

/** Puts what one piece of decoded sound holds of each kept stretch in its place in the file, and keeps the sound just outside each stretch. */
async function place(data: Buffer, position: number, sorted: Array<SliceCut & { edges: Edges }>, first: number, frame: number, fd: fs.promises.FileHandle): Promise<void> {
  const end = position + data.length;
  for (let i = first; i < sorted.length && (sorted[i].srcSample - H) * frame < end; i++) {
    const c = sorted[i];
    const start = c.srcSample * frame;
    const stop = (c.srcSample + c.samples) * frame;
    const body = overlap(data, position, start, stop);
    if (body) await writeAt(fd, body.part, c.destSample * frame + body.offset);
    const head = overlap(data, position, start - H * frame, start);
    if (head) head.part.copy(c.edges.head, head.offset);
    const tail = overlap(data, position, stop, stop + H * frame);
    if (tail) tail.part.copy(c.edges.tail, tail.offset);
  }
}

async function readAt(fd: fs.promises.FileHandle, position: number, length: number): Promise<Buffer> {
  const buf = Buffer.alloc(length);
  await fd.read(buf, 0, length, position);
  return buf;
}

/** Fades the first or last 4 ms of the whole edit, so it does not start or end on a step. */
async function fadeEnd(fd: fs.promises.FileHandle, cut: SliceCut, edge: 'in' | 'out', channels: number): Promise<void> {
  const frame = BYTES * channels;
  const n = Math.min(H, Math.floor(cut.samples / 2));
  if (n <= 0) return;
  const position = (edge === 'in' ? cut.destSample : cut.destSample + cut.samples - n) * frame;
  const buf = await readAt(fd, position, n * frame);
  for (let i = 0; i < n * channels; i++) {
    const at = Math.floor(i / channels);
    buf.writeInt16LE(Math.round(buf.readInt16LE(i * BYTES) * (edge === 'in' ? at / n : (n - 1 - at) / n)), i * BYTES);
  }
  await writeAt(fd, buf, position);
}

/**
 * Crossfades every join: over the 4 ms before it the stretch that ends keeps
 * playing while the next one comes in from the sound just before its start,
 * and over the 4 ms after it the ended stretch plays on into the sound just
 * after its end while it goes out. Equal power, so the level holds.
 */
async function crossfadeJoins(fd: fs.promises.FileHandle, cuts: Array<SliceCut & { edges: Edges }>, channels: number): Promise<void> {
  const frame = BYTES * channels;
  for (let i = 0; i + 1 < cuts.length; i++) {
    const before = cuts[i];
    const after = cuts[i + 1];
    // Not side by side in the edit (another source plays between them): each fades on its own, into and out of silence.
    if (before.destSample + before.samples !== after.destSample) {
      await fadeEnd(fd, before, 'out', channels);
      await fadeEnd(fd, after, 'in', channels);
      continue;
    }
    const h = Math.min(H, Math.floor(Math.min(before.samples, after.samples) / 2));
    if (h <= 0) continue;
    const position = (after.destSample - h) * frame;
    const buf = await readAt(fd, position, 2 * h * frame);
    for (let n = 0; n < 2 * h; n++) {
      const gain = crossfadeGains(n, 2 * h);
      for (let c = 0; c < channels; c++) {
        const at = (n * channels + c) * BYTES;
        const here = buf.readInt16LE(at);
        const leaving = n < h ? here : before.edges.tail.readInt16LE(((n - h) * channels + c) * BYTES);
        const arriving = n < h ? after.edges.head.readInt16LE(((H - h + n) * channels + c) * BYTES) : here;
        buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(leaving * gain.out + arriving * gain.in))), at);
      }
    }
    await writeAt(fd, buf, position);
  }
  if (cuts.length > 0) {
    await fadeEnd(fd, cuts[0], 'in', channels);
    await fadeEnd(fd, cuts[cuts.length - 1], 'out', channels);
  }
}

/**
 * Writes one person's edited sound to `outPath` as raw 16-bit samples at
 * 48 kHz: exactly `totalSamples` long, silent wherever their file has nothing.
 * `cuts` are in the order they play. `leadSec` is how long after the start of
 * the file its sound starts (ffmpegRun.ts probeMedia).
 *
 * The decoded sound is taken as it comes, first sample at time zero, which is
 * how a browser plays the file. Asking the resampler to line the first sample
 * up with its timestamp instead puts Opus 7 ms late: its timestamps count the
 * samples a decoder throws away at the start.
 */
export async function slicePerson(
  input: string, channels: number, cuts: SliceCut[], totalSamples: number, outPath: string, ctx: AudioContext, onProgress?: (fraction: number) => void, leadSec = 0,
): Promise<void> {
  const lead = Math.round(leadSec * SAMPLE_RATE);
  const frame = BYTES * channels;
  const withEdges = cuts.map((c) => ({ ...c, edges: { head: Buffer.alloc(H * frame), tail: Buffer.alloc(H * frame) } }));
  const sorted = [...withEdges].sort((a, b) => a.srcSample - b.srcSample);
  const lastByte = sorted.reduce((max, c) => Math.max(max, (c.srcSample + c.samples + H) * frame), 0);
  const fd = await fs.promises.open(`${outPath}.part`, 'w+');
  try {
    await fd.truncate(totalSamples * frame);
    const { child, done } = startFfmpeg([
      '-hide_banner', '-nostdin', '-loglevel', 'error', ...inputOptions(input), '-i', input, '-vn', '-map', '0:a:0',
      '-af', `aresample=${SAMPLE_RATE}:async=1000${lead > 0 ? `,adelay=${lead}S:all=1` : ''}`, '-ac', String(channels),
      '-t', (lastByte / frame / SAMPLE_RATE + 1).toFixed(3), '-f', 's16le', 'pipe:1',
    ], { ...ctx, rawStdout: true });
    done.catch(() => undefined);
    let position = 0;
    let first = 0;
    for await (const data of child.stdout as AsyncIterable<Buffer>) {
      while (first < sorted.length && (sorted[first].srcSample + sorted[first].samples + H) * frame <= position) first++;
      await place(data, position, sorted, first, frame, fd);
      position += data.length;
      onProgress?.(Math.min(1, position / Math.max(1, lastByte)));
    }
    await done;
    await crossfadeJoins(fd, withEdges, channels);
  } catch (error) {
    await fd.close();
    fs.rmSync(`${outPath}.part`, { force: true });
    throw error;
  }
  await fd.close();
  fs.renameSync(`${outPath}.part`, outPath);
}

export interface MixInput {
  voices: Array<{ path: string; channels: number; gain: number }>;
  sounds: Array<PlannedSound & { path: string }>;
  totalSamples: number;
  /** 'raw' leaves the sound untouched (one person's own track); 'off' only keeps the mix from clipping. */
  loudness: 'raw' | 'off' | '-14' | '-16';
  format: AudioFormat;
  outPath: string;
}

const BASE = ['-hide_banner', '-nostdin', '-nostats', '-progress', 'pipe:1', '-y'];

function inputArgs(mix: MixInput): string[] {
  return [...mix.voices.flatMap((v) => pcmInputArgs(v.path, v.channels)), ...mix.sounds.flatMap((s) => ['-i', s.path])];
}

/** Integrated loudness and true peak of a finished file. */
export async function measureLoudness(file: string, ctx: AudioContext): Promise<{ integrated: number; truePeak: number } | null> {
  const { stderr } = await runFfmpeg(['-hide_banner', '-nostdin', '-nostats', '-i', file, '-map', '0:a:0', '-af', 'ebur128=peak=true:framelog=verbose', '-f', 'null', '-'], ctx);
  return parseEbur128(stderr);
}

async function renderPass(mix: MixInput, graph: string, last: string, ctx: AudioContext, onTime: (sec: number) => void): Promise<void> {
  await runFfmpeg([...BASE, '-loglevel', 'error', ...inputArgs(mix), '-filter_complex', `${graph};${last}`, '-map', '[out]', ...audioEncodeArgs(mix.format), mix.outPath], { ...ctx, onTime });
}

/**
 * Mixes and encodes the sound to `mix.outPath`. Returns the loudness that was
 * measured on the finished file when a target was asked for.
 */
export async function mixAudio(mix: MixInput, ctx: AudioContext, onProgress?: (fraction: number) => void): Promise<Loudness | undefined> {
  const graph = mixGraph(mix.voices.map((v) => v.gain), mix.sounds, mix.totalSamples);
  const seconds = mix.totalSamples / SAMPLE_RATE;
  const step = (from: number, to: number) => (sec: number) => onProgress?.(from + (to - from) * Math.min(1, sec / seconds));
  if (mix.loudness === 'off' || mix.loudness === 'raw') {
    await renderPass(mix, graph, mix.loudness === 'raw' ? '[mix]anull[out]' : limiterFilter(mix.totalSamples), ctx, step(0, 1));
    return undefined;
  }
  const target = Number(mix.loudness);
  const first = await runFfmpeg([...BASE, '-loglevel', 'info', ...inputArgs(mix), '-filter_complex', `${graph};${measureFilter()}`, '-map', '[out]', '-f', 'null', '-'], { ...ctx, onTime: step(0, 0.4) });
  const measured = parseEbur128(first.stderr);
  if (!measured || !Number.isFinite(measured.integrated) || measured.integrated < -60) {
    // Silence has no loudness to correct.
    await renderPass(mix, graph, limiterFilter(mix.totalSamples), ctx, step(0.4, 1));
    return undefined;
  }
  return toTarget(mix, graph, target, measured, ctx, step(0.4, 0.95));
}

/**
 * Gain and limiter, then a check of the finished file; when the limiter (or
 * the encoder) took it off the target, the gain or the ceiling is corrected
 * and the pass run again. It stops short of the target when more gain would
 * push the limiter past what it may take off, or no longer makes it louder.
 */
async function toTarget(mix: MixInput, graph: string, target: number, measured: { integrated: number; truePeak: number }, ctx: AudioContext, onTime: (sec: number) => void): Promise<Loudness | undefined> {
  const most = TRUE_PEAK_DB - measured.truePeak + MAX_LIMITING_DB;
  let gain = Math.min(target - measured.integrated, most);
  let ceiling = TRUE_PEAK_DB;
  let result: { integrated: number; truePeak: number } | null = null;
  let last: { gain: number; integrated: number } | null = null;
  let flat = false;
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    await renderPass(mix, graph, gainLimitFilter(gain, ceiling, mix.totalSamples), ctx, pass === 0 ? onTime : () => undefined);
    result = await measureLoudness(mix.outPath, ctx);
    if (!result) break;
    const miss = target - result.integrated;
    const over = result.truePeak - TRUE_PEAK_DB;
    // How much loudness one dB of gain still buys once the limiter is working, from the last two passes.
    const bought = last && Math.abs(gain - last.gain) > 0.1 ? (result.integrated - last.integrated) / (gain - last.gain) : 0.8;
    flat = flat || Boolean(last && Math.abs(gain - last.gain) > 0.1 && bought < 0.15);
    const asLoudAsItGoes = miss > LOUDNESS_TOLERANCE && (flat || gain >= most - 0.05);
    if ((Math.abs(miss) <= LOUDNESS_TOLERANCE || asLoudAsItGoes) && over <= 0) break;
    logger.info('Export loudness corrected again', { pass, target, got: result.integrated, truePeak: result.truePeak, gain, ceiling });
    if (Math.abs(miss) > LOUDNESS_TOLERANCE && !asLoudAsItGoes) {
      last = { gain, integrated: result.integrated };
      gain = Math.min(most, Math.max(-40, gain + miss / Math.min(1, Math.max(0.3, bought))));
    }
    // The encoder put a peak back over the ceiling: hold the limiter that much lower.
    if (over > 0) ceiling -= over + 0.1;
  }
  if (!result) return undefined;
  const reached = Math.abs(target - result.integrated) <= REACHED_WITHIN;
  if (!reached) logger.warn('Export loudness target not reachable under the peak ceiling', { target, got: result.integrated, truePeak: result.truePeak, inputPeak: measured.truePeak });
  return { target, ...result, reached };
}
