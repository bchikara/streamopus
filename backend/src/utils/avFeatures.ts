/**
 * The numbers clip detection reads from a take's sound and picture
 * (services/avSignals). ffmpeg decodes each file thin: sound to 16 kHz mono,
 * pictures to 64x36 grey at 5 frames a second. Only the small series below are
 * kept, so an hour-long track holds a few megabytes at most.
 *
 * Sound, per 20 ms frame:
 *  - energyDb: the frame's level in dB (full scale).
 *  - bright: how much of the frame's energy is in fast changes, the energy of
 *    the first difference over twice the energy. Voiced speech sits low
 *    (around 0.05-0.2), breathy laughs and claps high, white noise near 1.
 * Plus loudness, the EBU R128 momentary loudness (LUFS) ffmpeg's ebur128
 * filter reports every 100 ms.
 *
 * Picture: the mean absolute change of each grey pixel between one sampled
 * frame and the one before (0-255).
 *
 * Pure: bytes in, numbers out.
 */

export const AV_SAMPLE_RATE = 16000;
export const FRAME_SEC = 0.02;
export const FRAME_SAMPLES = Math.round(AV_SAMPLE_RATE * FRAME_SEC);
/** ebur128 reports a value per 100 ms. */
export const LOUDNESS_STEP_SEC = 0.1;
export const VIDEO_FPS = 5;
export const VIDEO_W = 64;
export const VIDEO_H = 36;
const SILENT_DB = -100;

export interface TrackAudio {
  /** The person whose own mic this is; absent for a mix. */
  person?: string;
  energyDb: number[];
  bright: number[];
  /** Momentary loudness, one per LOUDNESS_STEP_SEC. Empty when ffmpeg reported none. */
  loudness: number[];
}

/** Collects 20 ms frame features from s16le mono PCM, in chunks of any size. */
export class AudioFeatureCollector {
  readonly energyDb: number[] = [];
  readonly bright: number[] = [];
  private carry = Buffer.alloc(0);
  private last = 0;

  push(chunk: Buffer): void {
    const data = this.carry.length ? Buffer.concat([this.carry, chunk]) : chunk;
    const bytes = FRAME_SAMPLES * 2;
    let at = 0;
    for (; at + bytes <= data.length; at += bytes) this.frame(data, at);
    this.carry = Buffer.from(data.subarray(at));
  }

  private frame(data: Buffer, at: number): void {
    let energy = 0;
    let diff = 0;
    let prev = this.last;
    for (let i = 0; i < FRAME_SAMPLES; i++) {
      const x = data.readInt16LE(at + i * 2) / 32768;
      energy += x * x;
      diff += (x - prev) * (x - prev);
      prev = x;
    }
    this.last = prev;
    const mean = energy / FRAME_SAMPLES;
    this.energyDb.push(mean > 1e-10 ? 10 * Math.log10(mean) : SILENT_DB);
    this.bright.push(energy > 1e-9 ? diff / (2 * energy) : 0);
  }

  finish(): { energyDb: number[]; bright: number[] } {
    return { energyDb: this.energyDb, bright: this.bright };
  }
}

/** Reads ebur128's momentary loudness out of ametadata's printed lines. */
export class LoudnessParser {
  readonly values: number[] = [];
  private rest = '';

  push(text: string): void {
    const lines = (this.rest + text).split('\n');
    this.rest = lines.pop() ?? '';
    for (const line of lines) this.line(line);
  }

  private line(line: string): void {
    const m = /^lavfi\.r128\.M=(-?[\d.]+|-?inf|nan)/.exec(line.trim());
    if (!m) return;
    const v = Number(m[1]);
    this.values.push(Number.isFinite(v) ? Math.max(-120, v) : -120);
  }

  finish(): number[] {
    if (this.rest) this.line(this.rest);
    this.rest = '';
    return this.values;
  }
}

/** Mean absolute change between consecutive grey frames, one value per frame (the first is 0). */
export class MotionCollector {
  readonly motion: number[] = [];
  private carry = Buffer.alloc(0);
  private prev: Buffer | null = null;

  push(chunk: Buffer): void {
    const size = VIDEO_W * VIDEO_H;
    const data = this.carry.length ? Buffer.concat([this.carry, chunk]) : chunk;
    let at = 0;
    for (; at + size <= data.length; at += size) {
      const frame = data.subarray(at, at + size);
      this.motion.push(this.prev ? meanAbsDiff(frame, this.prev) : 0);
      this.prev = Buffer.from(frame);
    }
    this.carry = Buffer.from(data.subarray(at));
  }

  finish(): number[] {
    return this.motion;
  }
}

function meanAbsDiff(a: Buffer, b: Buffer): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

/**
 * Loudness from frame energy when ebur128 said nothing: the mean power over
 * the 400 ms leading to each 100 ms step, in dB. Not LUFS, but every detector
 * only compares a track with itself, so the offset does not matter.
 */
export function loudnessFromEnergy(energyDb: number[]): number[] {
  const per = Math.round(LOUDNESS_STEP_SEC / FRAME_SEC);
  const span = per * 4;
  const out: number[] = [];
  for (let end = per; end <= energyDb.length; end += per) {
    let p = 0;
    const from = Math.max(0, end - span);
    for (let i = from; i < end; i++) p += 10 ** (energyDb[i] / 10);
    const mean = p / (end - from);
    out.push(mean > 1e-12 ? 10 * Math.log10(mean) : -120);
  }
  return out;
}
