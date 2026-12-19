/**
 * The editor's mix meter maths: sample peak per channel, a clip flag, and loudness after ITU-R BS.1770
 * (K-weighting: the high shelf and the high-pass of the standard, channels summed with weight 1,
 * -0.691 offset), momentary over 400 ms and short-term over 3 s, as EBU R128 meters show it (Tech 3341)
 * and as the export's ffmpeg ebur128 measures it. Updated every 100 ms.
 *
 * Self-contained (no imports, no outer names) because its source text also runs on the audio thread
 * (player/fxWorklet.ts). Checked against a 1 kHz sine (EBU Tech 3341 case 1) and against ffmpeg's
 * ebur128 by lib/edit/__checks__/meter.check.mjs.
 */

export interface MeterReading {
  /** Highest sample of each channel in the last 100 ms, linear. */ peak: [number, number];
  /** LUFS over the last 400 ms and 3 s; -Infinity in silence. */ momentary: number; shortTerm: number;
  /** A sample reached full scale in the last 100 ms. */ clipped: boolean;
}

/** K-weighting for a sample rate: two biquads, each { b: [b0, b1, b2], a: [a1, a2] } (a0 = 1). */
export function kWeighting(sampleRate: number): Array<{ b: number[]; a: number[] }> {
  const shelf = (() => {
    const f0 = 1681.974450955533;
    const G = 3.999843853973347;
    const Q = 0.7071752369554196;
    const K = Math.tan((Math.PI * f0) / sampleRate);
    const Vh = 10 ** (G / 20);
    const Vb = Vh ** 0.4996667741545416;
    const a0 = 1 + K / Q + K * K;
    return { b: [(Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0], a: [(2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0] };
  })();
  const highpass = (() => {
    const f0 = 38.13547087602444;
    const Q = 0.5003270373238773;
    const K = Math.tan((Math.PI * f0) / sampleRate);
    const a0 = 1 + K / Q + K * K;
    return { b: [1, -2, 1], a: [(2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0] };
  })();
  return [shelf, highpass];
}

/**
 * A meter for one stream of up to two channels. The returned function takes each block of samples and
 * gives a reading whenever a 100 ms step is complete (null otherwise). `kWeights` is kWeighting(sampleRate),
 * passed in so this stays self-contained.
 */
export function createMeter(sampleRate: number, kWeights: Array<{ b: number[]; a: number[] }>) {
  const step = Math.round(sampleRate / 10);
  const state = [0, 1].map(() => kWeights.map(() => [0, 0, 0, 0]));
  const blocks: number[] = [];
  const sums = [0, 0];
  const peaks = [0, 0];
  let count = 0;
  let clipped = false;
  const lufs = (n: number) => {
    const use = blocks.slice(-n);
    if (use.length === 0) return -Infinity;
    const mean = use.reduce((s, x) => s + x, 0) / use.length;
    return mean > 0 ? -0.691 + 10 * Math.log10(mean) : -Infinity;
  };
  return (chs: Float32Array[], n: number): MeterReading | null => {
    let out: MeterReading | null = null;
    const c = Math.min(2, chs.length);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < c; k++) {
        let x = chs[k][i];
        const ax = Math.abs(x);
        if (ax > peaks[k]) peaks[k] = ax;
        if (ax >= 1) clipped = true;
        for (let f = 0; f < kWeights.length; f++) {
          const { b, a } = kWeights[f];
          const s = state[k][f];
          const y = b[0] * x + b[1] * s[0] + b[2] * s[1] - a[0] * s[2] - a[1] * s[3];
          s[1] = s[0]; s[0] = x; s[3] = s[2]; s[2] = y;
          x = y;
        }
        sums[k] += x * x;
      }
      if (++count >= step) {
        // A mono stream is one channel at weight 1, as BS.1770 counts it.
        blocks.push((sums[0] + sums[1]) / count);
        if (blocks.length > 30) blocks.shift();
        out = { peak: [peaks[0], c > 1 ? peaks[1] : peaks[0]], momentary: lufs(4), shortTerm: lufs(30), clipped };
        sums[0] = 0; sums[1] = 0; peaks[0] = 0; peaks[1] = 0; count = 0; clipped = false;
      }
    }
    return out;
  };
}

/** dBFS of a linear level (-Infinity at 0). */
export const dbfs = (v: number): number => (v > 0 ? 20 * Math.log10(v) : -Infinity);
