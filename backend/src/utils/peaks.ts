/**
 * The arithmetic behind the editor's detailed waveform (services/trackPeaks.ts),
 * kept free of I/O so it can be checked on its own: turning a stream of raw
 * sound into one loudest-sample byte per 10 ms, and thinning stored peaks to
 * the rate a zoom level asks for.
 */

/** Sound is decoded to mono 16-bit at this rate: plenty for a picture of loudness, and fast. */
export const PEAK_SAMPLE_RATE = 8000;
/** Peaks per second that are stored. Lower rates are made from these. */
export const BASE_PER = 100;
export const PER_OPTIONS = [10, 20, 50, 100] as const;
export type Per = (typeof PER_OPTIONS)[number];

const WINDOW = PEAK_SAMPLE_RATE / BASE_PER;

export interface CollectedPeaks { bytes: Buffer; samples: number; duration: number }

/**
 * Fed raw s16le mono chunks of any size, in order; holds only the peaks (one
 * byte per 10 ms), never the sound, so a long track costs kilobytes.
 */
export class PeakCollector {
  private out = Buffer.alloc(64 * 1024);
  private count = 0;
  private max = 0;
  private inWindow = 0;
  private samples = 0;
  private carry: number | null = null;

  push(chunk: Buffer): void {
    let i = 0;
    if (this.carry !== null && chunk.length > 0) {
      this.sample(((chunk[0] << 8) | this.carry) << 16 >> 16);
      this.carry = null;
      i = 1;
    }
    for (; i + 1 < chunk.length; i += 2) this.sample(chunk.readInt16LE(i));
    if (i < chunk.length) this.carry = chunk[i];
  }

  private sample(v: number): void {
    const abs = v < 0 ? -v : v;
    if (abs > this.max) this.max = abs;
    this.samples++;
    if (++this.inWindow === WINDOW) this.flush();
  }

  private flush(): void {
    if (this.count === this.out.length) {
      const bigger = Buffer.alloc(this.out.length * 2);
      this.out.copy(bigger);
      this.out = bigger;
    }
    this.out[this.count++] = Math.min(255, Math.round((this.max / 32768) * 255));
    this.max = 0;
    this.inWindow = 0;
  }

  finish(): CollectedPeaks {
    if (this.inWindow > 0) this.flush();
    return { bytes: Buffer.from(this.out.subarray(0, this.count)), samples: this.samples, duration: Math.round((this.samples / PEAK_SAMPLE_RATE) * 1000) / 1000 };
  }
}

/** Stored bytes as 0..1 values at `per` peaks per second: each value is the loudest of the peaks it replaces. */
export function peaksAt(bytes: Uint8Array, per: Per): number[] {
  const group = BASE_PER / per;
  const out = new Array<number>(Math.ceil(bytes.length / group));
  for (let o = 0, i = 0; o < out.length; o++) {
    let max = 0;
    for (const end = Math.min(bytes.length, i + group); i < end; i++) if (bytes[i] > max) max = bytes[i];
    out[o] = Math.round((max / 255) * 1000) / 1000;
  }
  return out;
}

export function parsePer(raw: unknown): Per | null {
  if (raw === undefined) return 20;
  const n = typeof raw === 'string' && /^\d{2,3}$/.test(raw) ? Number(raw) : Number.NaN;
  return (PER_OPTIONS as readonly number[]).includes(n) ? (n as Per) : null;
}
