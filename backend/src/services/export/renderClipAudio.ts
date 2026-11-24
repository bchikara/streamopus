import fs from 'fs';
import path from 'path';
import type { GainPoint } from '../../utils/clipGain';
import { voiceInput, type CleanEnv } from './cleanVoices';
import type { PreparedInput } from './inputs';
import { detachedLayers, type DetachedLayer } from './planClipAudio';
import { SAMPLE_RATE, type PlanSource, type Voice } from './planTimeline';
import { slicePerson, type AudioContext } from './renderAudio';
import { applyVoiceFx, voiceFxOf } from './renderVoiceFx';
import type { VoiceFx } from '../../utils/voiceFx';

/**
 * The per-clip sound of an export, rendered (planned in planClipAudio.ts): a person's edited raw
 * sound multiplied by a level curve, and each person's part of the detached clip sounds sliced into
 * files of their own, as long as the edit, that join the mix (and the person's separate track) as
 * further voices of that person.
 */

const BYTES = 2;
/** Samples handled per read (about 0.7 s of stereo). */
const BLOCK = 32768;

/**
 * Writes `inPath` (raw 16-bit, `channels` interleaved, 48 kHz) to `outPath` multiplied by the curve
 * (`points` in seconds, straight lines between them). Stretches at a level of exactly 1 are copied
 * as they are. Written to a part file and renamed, so a run that stops half way leaves no file that
 * looks finished.
 */
export async function applyCurve(inPath: string, outPath: string, channels: number, points: ReadonlyArray<GainPoint>, ctx: { signal: AbortSignal }): Promise<void> {
  const src = await fs.promises.open(inPath, 'r');
  const dst = await fs.promises.open(`${outPath}.part`, 'w');
  try {
    const frame = BYTES * channels;
    const buf = Buffer.alloc(BLOCK * frame);
    let sample = 0;
    let k = 0;
    for (;;) {
      if (ctx.signal.aborted) throw new Error('aborted');
      const { bytesRead } = await src.read(buf, 0, buf.length, sample * frame);
      if (bytesRead <= 0) break;
      const n = Math.floor(bytesRead / frame);
      for (let i = 0; i < n; i++) {
        const t = (sample + i) / SAMPLE_RATE;
        while (k + 1 < points.length && points[k + 1][0] <= t) k++;
        const g = levelAt(points, k, t);
        if (g === 1) continue;
        for (let c = 0; c < channels; c++) {
          const at = (i * channels + c) * BYTES;
          buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(buf.readInt16LE(at) * g))), at);
        }
      }
      await dst.write(buf, 0, n * frame);
      sample += n;
      if (n * frame < bytesRead) break;
    }
  } catch (error) {
    await dst.close();
    await src.close();
    fs.rmSync(`${outPath}.part`, { force: true });
    throw error;
  }
  await dst.close();
  await src.close();
  fs.renameSync(`${outPath}.part`, outPath);
}

/** The level at `t`, with `k` the last point at or before it (walked forward by the caller). */
function levelAt(points: ReadonlyArray<GainPoint>, k: number, t: number): number {
  if (points.length === 0) return 1;
  const [t0, g0] = points[k];
  if (t <= t0 || k + 1 >= points.length) return g0;
  const [t1, g1] = points[k + 1];
  return t1 - t0 < 1e-12 ? g1 : g0 + ((g1 - g0) * (t - t0)) / (t1 - t0);
}

/**
 * A person's sliced raw sound (`raw`) made final at `file`: through their voice EQ and gate when they have
 * one, then multiplied by `points` when there are any. `raw` is removed after.
 */
export async function shapeVoice(raw: string, file: string, channels: number, fx: VoiceFx | undefined, points: ReadonlyArray<GainPoint>, ctx: { signal: AbortSignal }): Promise<void> {
  let at = raw;
  if (fx) {
    const next = points.length ? `${file}.fx` : file;
    await applyVoiceFx(at, next, channels, fx, ctx);
    fs.rmSync(at, { force: true });
    at = next;
  }
  if (points.length) { await applyCurve(at, file, channels, points, ctx); fs.rmSync(at, { force: true }); }
}

export interface SlicedVoice { path: string; channels: number; gain: number; personId: string }
type Env = CleanEnv & AudioContext & { sources: PlanSource[] };

/** One person's part of one layer of detached sounds, as a raw file as long as the edit. A file already there (an export picked up again) is kept. */
async function sliceLayer(v: Voice, layer: DetachedLayer, index: number, totalSamples: number, inputs: Map<string, PreparedInput>, e: Env): Promise<SlicedVoice> {
  const input = await voiceInput(v.trackId, inputs, e);
  const channels = Math.min(2, Math.max(1, input.probe.audio?.channels ?? 1));
  const file = path.join(e.workDir, `detached_${v.source}_${v.personId}_${index}.pcm`);
  if (!fs.existsSync(file)) {
    const raw = `${file}.cut`;
    if (!fs.existsSync(raw)) await slicePerson(input.input, channels, layer.cuts, totalSamples, raw, e, undefined, input.probe.audio?.leadSec ?? 0);
    await shapeVoice(raw, file, channels, voiceFxOf(e.doc, v.personId), layer.points, e);
  }
  return { path: file, channels, gain: v.gain, personId: v.personId };
}

/**
 * Every heard person's part of the detached clip sounds, as further voices with that person's gain.
 * Empty when the edit has none.
 */
export async function detachedVoices(voices: Voice[], totalSamples: number, inputs: Map<string, PreparedInput>, e: Env): Promise<SlicedVoice[]> {
  const layers = detachedLayers(e.doc, e.sources, totalSamples);
  const out: SlicedVoice[] = [];
  for (const [index, layer] of layers.entries()) {
    for (const v of voices) if (v.source === layer.source) out.push(await sliceLayer(v, layer, index, totalSamples, inputs, e));
  }
  return out;
}
