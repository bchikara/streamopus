/**
 * A person's voice repair: de-ess, reduce room echo and remove mouth clicks, each an amount 1..100
 * (absent = off). The same numbers run in the preview (the `cue-deess` and `cue-dereverb` worklets
 * run the functions below) and the export (ffmpeg `biquad`, `aeval`, `sidechaincompress` and
 * `sidechaingate` with the same coefficients), so both hear the same thing; mouth clicks are removed
 * by ffmpeg `adeclick` in the export only (its autoregressive repair has no small worklet twin).
 *
 * Level-free: both de-ess and echo reduction listen to a signal divided by the voice's own level (a
 * one-pole follower of |x|), so a quiet and a loud recording are treated alike; a fixed
 * threshold would do nothing to one and chew the other.
 * De-ess: the voice is turned down for as long as its band above DEESS_HZ is loud against the whole
 * voice (an S is mostly that band, a vowel hardly any); a wideband de-esser, since splitting the band
 * by subtraction leaves the S's lower half untouched. Reduce room echo: ffmpeg has no de-reverb, so this is a downward
 * expander keyed on the same relative level: it turns the decaying tail after each word down, which
 * shortens the echo; it cannot take echo out from under the words themselves.
 * Research (2026-11-25): Descript Studio Sound and Adobe Podcast Enhance fold these into one
 * "enhance" amount; Audition, iZotope RX and Resolve's Fairlight offer them as separate de-esser,
 * de-reverb and mouth de-click tools, each with a single amount. Users ask for the separate tools
 * when one problem (a harsh S, a kitchen echo, lip smacks) is all that is wrong.
 *
 * The export's word for word copy of frontend/lib/edit/voiceRepair.ts (the preview's); the editor's
 * lib/edit/__checks__/voice-repair.check.mjs holds both to the same code and to ffmpeg itself.
 */

export interface Repair { deess?: number; dereverb?: number; declick?: number }
export type RepairTool = keyof Repair;
export const REPAIR_TOOLS: RepairTool[] = ['deess', 'dereverb', 'declick'];
/** Where a tool starts when it is turned on. */
export const REPAIR_DEFAULT = 40;
/**
 * The level followers' time constants: the de-esser compares the high band with the whole voice of the
 * last few milliseconds (an S is mostly high band, a vowel hardly any); echo reduction compares the
 * voice with its level over the last second or two, which a decaying tail falls under and a word does not.
 */
export const DEESS_ENV_SEC = 0.01;
export const ECHO_ENV_SEC = 1.5;
/** Echo reduction's key is the voice over its level times this (-12 dB), so its threshold can sit above that level (sidechaingate takes 0..1). */
export const ECHO_SCALE = 0.25;
/** The level under which the voice counts as silence (linear, -50 dBFS). */
export const ENV_FLOOR = 0.00316228;
export const DEESS_HZ = 5000;

const round12 = (n: number) => Number(n.toPrecision(12));
const lerp = (amount: number, a: number, b: number) => a + ((b - a) * Math.min(100, Math.max(0, amount))) / 100;
const dbLin = (db: number) => round12(10 ** (db / 20));

/** The level follower as a one-pole: e = (1 - p) |x| + p e, coefficients rounded so both sides run the same numbers. */
export function envCoeffs(sampleRate: number, sec: number): { b0: number; p: number } {
  const p = round12(Math.exp(-1 / (sec * sampleRate)));
  return { b0: round12(1 - p), p };
}

/** The de-esser's band split: a second order high-pass at DEESS_HZ (RBJ), normalised to a0 = 1, rounded. */
export function deessBand(sampleRate: number): { b: [number, number, number]; a: [number, number, number] } {
  const w0 = (2 * Math.PI * DEESS_HZ) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * Math.SQRT1_2);
  const a0 = 1 + alpha;
  return { b: [round12((1 + cos) / 2 / a0), round12(-(1 + cos) / a0), round12((1 + cos) / 2 / a0)], a: [1, round12((-2 * cos) / a0), round12((1 - alpha) / a0)] };
}

/** De-ess compressor settings for an amount (threshold relative to the voice's level, linear). */
export function deessParams(amount: number): { threshold: number; ratio: number; attackMs: number; releaseMs: number; knee: number } {
  return { threshold: dbLin(Math.round(lerp(amount, -4, -16) * 10) / 10), ratio: Math.round(lerp(amount, 1.5, 4) * 100) / 100, attackMs: 1, releaseMs: 40, knee: 2.82843 };
}

/** Echo reduction expander settings for an amount (threshold relative to the voice's level, linear). */
export function dereverbParams(amount: number): { threshold: number; range: number; ratio: number; attackMs: number; releaseMs: number; knee: number } {
  return {
    threshold: dbLin(Math.round(lerp(amount, -14, -7) * 10) / 10), range: dbLin(Math.round(lerp(amount, -10, -24) * 10) / 10),
    ratio: Math.round(lerp(amount, 2, 4) * 100) / 100, attackMs: 2, releaseMs: 20, knee: 2.82843,
  };
}

/**
 * adeclick settings for an amount: a lower threshold finds smaller clicks and a wider burst joins
 * longer ones (measured: threshold 2 with burst 4 repairs 6 and 12 sample clicks at -16 dBFS that 3
 * with burst 2 leaves). Never under 2: at 1.5 adeclick takes 1.5 s per second of noisy speech, at 2
 * about 0.03 s. ffmpeg's default window; shorter windows miss clicks.
 */
export function declickParams(amount: number): { threshold: number; window: number; overlap: number; arorder: number; burst: number } {
  return { threshold: Math.round(lerp(amount, 3, 2) * 10) / 10, window: 55, overlap: 75, arorder: 2, burst: Math.round(lerp(amount, 2, 4) * 10) / 10 };
}

/** The preview's de-esser settings at a sample rate (the `cue-deess` worklet's processorOptions). */
export function deessOptions(amount: number, sampleRate: number) {
  const { b, a } = deessBand(sampleRate);
  const env = envCoeffs(sampleRate, DEESS_ENV_SEC);
  return { b, a, eb0: env.b0, ep: env.p, floor: ENV_FLOOR, ...deessParams(amount) };
}

/** The preview's echo reduction settings at a sample rate (the `cue-dereverb` worklet's processorOptions). */
export function dereverbOptions(amount: number, sampleRate: number) {
  const env = envCoeffs(sampleRate, ECHO_ENV_SEC);
  return { eb0: env.b0, ep: env.p, floor: ENV_FLOOR, scale: ECHO_SCALE, ...dereverbParams(amount) };
}

/**
 * ffmpeg's sidechaingate (libavfilter/af_agate.c: downward mode, RMS detection, channels averaged,
 * makeup 1) keyed on the voice divided by its own level (the export's `aeval` step), for the preview.
 * Returns a function that treats one block in place, all channels. Self-contained (no outer names):
 * its source text is also sent to the audio thread.
 */
export function createDereverb(sampleRate: number, eb0: number, ep: number, floor: number, scale: number, threshold: number, ratio: number, attackMs: number, releaseMs: number, knee: number, range: number) {
  const linThres = threshold * threshold;
  const kneeSqrt = Math.sqrt(knee);
  const attackCoeff = Math.min(1, 1 / ((attackMs * sampleRate) / 4000));
  const releaseCoeff = Math.min(1, 1 / ((releaseMs * sampleRate) / 4000));
  const linKneeStop = linThres * kneeSqrt;
  const thres = Math.log(linThres);
  const kneeStart = Math.log(linThres / kneeSqrt);
  const kneeStop = Math.log(linKneeStop);
  const env = new Float64Array(8);
  let linSlope = 0;
  const hermite = (x: number, x0: number, x1: number, p0: number, p1: number, m0: number, m1: number) => {
    const width = x1 - x0;
    const t = (x - x0) / width;
    const mm0 = m0 * width;
    const mm1 = m1 * width;
    return (2 * p0 + mm0 - 2 * p1 + mm1) * t * t * t + (-3 * p0 - 2 * mm0 + 3 * p1 - mm1) * t * t + mm0 * t + p0;
  };
  const outputGain = (lin: number) => {
    const slope = Math.log(lin);
    let gain = (slope - thres) * ratio + thres;
    if (knee > 1 && slope > kneeStart) gain = hermite(slope, kneeStart, kneeStop, (kneeStart - thres) * ratio + thres, kneeStop, ratio, 1);
    return Math.max(range, Math.exp(gain - slope));
  };
  return (chs: Float32Array[] | Float64Array[], n: number, gains?: Float32Array) => {
    const c = chs.length;
    for (let i = 0; i < n; i++) {
      let level = 0;
      for (let k = 0; k < c; k++) {
        const x = chs[k][i];
        env[k] = eb0 * Math.abs(x) + ep * env[k];
        level += Math.abs(x * (scale / Math.max(env[k], floor)));
      }
      level /= c;
      level *= level;
      linSlope += (level - linSlope) * (level > linSlope ? attackCoeff : releaseCoeff);
      const g = linSlope > 0 && linSlope < linKneeStop ? outputGain(linSlope) : 1;
      for (let k = 0; k < c; k++) chs[k][i] *= g;
      if (gains) gains[i] = g;
    }
  };
}

/**
 * ffmpeg's sidechaincompress (libavfilter/af_sidechaincompress.c: RMS detection, channels averaged,
 * makeup 1) keyed on the high band divided by the voice's level, applied to the voice.
 * Returns a function that de-esses one block in place, all channels. Self-contained.
 */
export function createDeesser(sampleRate: number, b: number[], a: number[], eb0: number, ep: number, floor: number, threshold: number, ratio: number, attackMs: number, releaseMs: number, knee: number) {
  const thres = Math.log(threshold);
  const kneeStart = Math.log(threshold / Math.sqrt(knee));
  const adjKneeStart = (threshold / Math.sqrt(knee)) ** 2;
  const kneeStop = Math.log(threshold * Math.sqrt(knee));
  const attackCoeff = Math.min(1, 1 / ((attackMs * sampleRate) / 4000));
  const releaseCoeff = Math.min(1, 1 / ((releaseMs * sampleRate) / 4000));
  const st: Record<number, Float64Array> = {};
  let linSlope = 0;
  const hermite = (x: number, x0: number, x1: number, p0: number, p1: number, m0: number, m1: number) => {
    const width = x1 - x0;
    const t = (x - x0) / width;
    const mm0 = m0 * width;
    const mm1 = m1 * width;
    return (2 * p0 + mm0 - 2 * p1 + mm1) * t * t * t + (-3 * p0 - 2 * mm0 + 3 * p1 - mm1) * t * t + mm0 * t + p0;
  };
  const outputGain = (level: number) => {
    const slope = Math.log(level) * 0.5;
    let gain = (slope - thres) / ratio + thres;
    if (knee > 1 && slope < kneeStop) gain = hermite(slope, kneeStart, kneeStop, kneeStart, (kneeStop - thres) / ratio + thres, 1, 1 / ratio);
    return Math.exp(gain - slope);
  };
  return (chs: Float32Array[] | Float64Array[], n: number, gains?: Float32Array) => {
    const c = chs.length;
    for (let i = 0; i < n; i++) {
      let level = 0;
      for (let k = 0; k < c; k++) {
        const s = st[k] ?? (st[k] = new Float64Array(5));
        const x = chs[k][i];
        const h = b[0] * x + b[1] * s[0] + b[2] * s[1] - a[1] * s[2] - a[2] * s[3];
        s[1] = s[0]; s[0] = x; s[3] = s[2]; s[2] = h;
        s[4] = eb0 * Math.abs(x) + ep * s[4];
        level += Math.abs(h * (1 / Math.max(s[4], floor)));
      }
      level /= c;
      level *= level;
      linSlope += (level - linSlope) * (level > linSlope ? attackCoeff : releaseCoeff);
      const g = linSlope > 0 && linSlope > adjKneeStart ? outputGain(linSlope) : 1;
      for (let k = 0; k < c; k++) chs[k][i] *= g;
      if (gains) gains[i] = g;
    }
  };
}

const n12 = (n: number) => round12(n).toString();
/** The level follower's graph piece: `[<id>s]` in, `[<id>r]` out, 1 / max(level, floor) per channel. */
function inverseLevel(id: string, sampleRate: number, sec: number, scale: number): string {
  const { b0, p } = envCoeffs(sampleRate, sec);
  return `[${id}s]aeval=exprs=abs(val(ch)):c=same,biquad=b0=${n12(b0)}:b1=0:b2=0:a0=1:a1=${n12(-p)}:a2=0:r=f64,aeval=exprs=${scale}/max(val(ch)\\,${ENV_FLOOR}):c=same[${id}r]`;
}

/** The export's de-esser: sidechaincompress on the voice, keyed on its high band over its level. */
export function deessFilter(amount: number, sampleRate: number): string {
  const { b, a } = deessBand(sampleRate);
  const q = deessParams(amount);
  const hp = `biquad=b0=${n12(b[0])}:b1=${n12(b[1])}:b2=${n12(b[2])}:a0=1:a1=${n12(a[1])}:a2=${n12(a[2])}:r=f64`;
  return `asplit=3[dsx][dsh][dss];${inverseLevel('ds', sampleRate, DEESS_ENV_SEC, 1)};[dsh]${hp}[dshp];[dshp][dsr]amultiply[dsn];`
    + `[dsx][dsn]sidechaincompress=threshold=${q.threshold}:ratio=${q.ratio}:attack=${q.attackMs}:release=${q.releaseMs}:makeup=1:knee=${q.knee}:detection=rms:link=average`;
}

/** The export's echo reduction: sidechaingate on the voice, keyed on the voice over its level. */
export function dereverbFilter(amount: number, sampleRate: number): string {
  const q = dereverbParams(amount);
  return `asplit=3[rvx][rvy][rvs];${inverseLevel('rv', sampleRate, ECHO_ENV_SEC, ECHO_SCALE)};[rvy][rvr]amultiply[rvn];`
    + `[rvx][rvn]sidechaingate=threshold=${q.threshold}:range=${q.range}:ratio=${q.ratio}:attack=${q.attackMs}:release=${q.releaseMs}:knee=${q.knee}:detection=rms:link=average`;
}

export function declickFilter(amount: number): string {
  const q = declickParams(amount);
  return `adeclick=window=${q.window}:overlap=${q.overlap}:arorder=${q.arorder}:threshold=${q.threshold}:burst=${q.burst}`;
}

const amountOf = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 1 ? Math.round(Math.min(100, v)) : undefined);

/** Repair amounts as stored: whole numbers 1..100, anything else dropped. */
export function sanitizeRepair(raw: Record<string, unknown>): Repair {
  const out: Repair = {};
  for (const tool of REPAIR_TOOLS) { const v = amountOf(raw[tool]); if (v !== undefined) out[tool] = v; }
  return out;
}

export const hasRepair = (r: Repair | undefined): boolean => Boolean(r && REPAIR_TOOLS.some((t) => typeof r[t] === 'number'));
