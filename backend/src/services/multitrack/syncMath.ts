import { parabolicPeak, xcorr } from './fft';

/**
 * Finds where one recording sits on another's timeline from their sound
 * alone, the way Premiere's "Synchronize by audio", Resolve's "Auto sync audio
 * based on waveform" and PluralEyes do it, in two stages:
 *
 * 1. Coarse: the loudness envelope of each file (10 ms frames, log energy,
 *    slow changes removed so gain and noise floor do not matter) is
 *    cross-correlated over the first COARSE_SEC of both. Normalised by the
 *    overlap at every lag, so a short file is not penalised. Accepted only
 *    when the peak stands well clear of every other lag (peak-to-sidelobe
 *    ratio), which is what tells unrelated audio apart: it is reported as not
 *    found rather than placed at a wrong offset.
 * 2. Fine: GCC-PHAT on raw 16 kHz windows spread over the whole overlap, each
 *    searched only near the coarse answer, peak refined between samples. The
 *    windows must agree; a straight line through them gives the clock drift
 *    (two devices' sample clocks differ by tens of ppm, a frame every 10-20 min),
 *    corrected later by a constant rate change, as PluralEyes does.
 *
 * Times are seconds. `start` of B on A: B's time 0 is at A's time `start`.
 */

export interface SoundReader {
  /** Samples per second. */
  rate: number;
  /** Total samples. */
  length: number;
  /** `n` samples from `start`; anything outside the file reads as silence. */
  read(start: number, n: number): Float32Array;
}

export const SYNC_RATE = 16000;
export const ENV_RATE = 100;
/** How much of each file the coarse search compares (the files must overlap inside it). */
export const COARSE_SEC = 30 * 60;
/** Coarse match: the peak must be this many standard deviations above the other lags. */
export const COARSE_PSR_MIN = 9;
export const COARSE_RHO_MIN = 0.12;
const MIN_OVERLAP_SEC = 8;
/** Fine windows: length, first search range around the coarse answer, peak clearness. */
export const FINE_WIN_SEC = 12;
const FIRST_RANGE_SEC = 0.3;
const FINE_PSR_MIN = 7;
/** Windows that disagree with the line through the others by more than this are dropped. */
const AGREE_SEC = 0.002;
/** Most fine windows per pair. */
const MAX_WINDOWS = 7;
/** Drift is only measured across at least this span of overlap. */
const DRIFT_SPAN_SEC = 120;

export interface Mapping { start: number; k: number }
export interface WindowResult { at: number; lag: number; psr: number; used: boolean }
export interface PairResult {
  found: boolean;
  /** B on A: A time = start + k * B time. */
  map: Mapping;
  driftPpm: number;
  /** 0..1. */
  confidence: number;
  coarse: { lag: number; rho: number; psr: number };
  windows: WindowResult[];
  /** RMS disagreement of the used windows with the fitted line, seconds. */
  spread: number;
  reason?: string;
}

export function arrayReader(samples: Float32Array, rate: number): SoundReader {
  return {
    rate, length: samples.length,
    read(start: number, n: number): Float32Array {
      const out = new Float32Array(n);
      const from = Math.max(0, start);
      const to = Math.min(samples.length, start + n);
      if (to > from) out.set(samples.subarray(from, to), from - start);
      return out;
    },
  };
}

/** Log-energy envelope at ENV_RATE of the first `maxSec`, with its 1 s moving average removed. */
export function envelope(reader: SoundReader, maxSec = COARSE_SEC): Float64Array {
  const hop = Math.round(reader.rate / ENV_RATE);
  const frames = Math.floor(Math.min(reader.length, maxSec * reader.rate) / hop);
  const env = new Float64Array(frames);
  const BLOCK = 1000;
  for (let f0 = 0; f0 < frames; f0 += BLOCK) {
    const nf = Math.min(BLOCK, frames - f0);
    const s = reader.read(f0 * hop, nf * hop);
    for (let f = 0; f < nf; f++) {
      let e = 0;
      for (let i = f * hop; i < (f + 1) * hop; i++) e += s[i] * s[i];
      env[f0 + f] = Math.log10(1e-7 + e / hop);
    }
  }
  const W = ENV_RATE;
  const pre = new Float64Array(frames + 1);
  for (let i = 0; i < frames; i++) pre[i + 1] = pre[i] + env[i];
  const out = new Float64Array(frames);
  for (let i = 0; i < frames; i++) {
    const lo = Math.max(0, i - W / 2);
    const hi = Math.min(frames, i + W / 2 + 1);
    out[i] = env[i] - (pre[hi] - pre[lo]) / (hi - lo);
  }
  return out;
}

/** Mean and standard deviation of `v` at every index where `keep` says so. */
function stats(v: Float64Array, keep: (i: number) => boolean): { mean: number; std: number } {
  let n = 0; let s = 0; let s2 = 0;
  for (let i = 0; i < v.length; i++) if (keep(i)) { n++; s += v[i]; s2 += v[i] * v[i]; }
  const mean = n ? s / n : 0;
  return { mean, std: n ? Math.sqrt(Math.max(1e-24, s2 / n - mean * mean)) : 1 };
}

/** Coarse lag of B on A in seconds from their envelopes, with how clear it is. */
export function coarseLag(envA: Float64Array, envB: Float64Array): { lag: number; rho: number; psr: number } {
  const minOv = MIN_OVERLAP_SEC * ENV_RATE;
  if (envA.length < minOv || envB.length < minOv) return { lag: 0, rho: 0, psr: 0 };
  const { c, zero } = xcorr(envA, envB);
  const sq = (v: Float64Array) => { const p = new Float64Array(v.length + 1); for (let i = 0; i < v.length; i++) p[i + 1] = p[i] + v[i] * v[i]; return p; };
  const pa = sq(envA); const pb = sq(envB);
  const na = envA.length; const nb = envB.length;
  const rho = new Float64Array(c.length);
  const valid = new Uint8Array(c.length);
  for (let idx = 0; idx < c.length; idx++) {
    const k = idx - zero;
    const a0 = Math.max(0, k); const a1 = Math.min(na, nb + k);
    if (a1 - a0 < minOv) continue;
    const ea = pa[a1] - pa[a0]; const eb = pb[a1 - k] - pb[a0 - k];
    if (ea <= 0 || eb <= 0) continue;
    rho[idx] = c[idx] / Math.sqrt(ea * eb);
    valid[idx] = 1;
  }
  let best = -1;
  for (let i = 0; i < rho.length; i++) if (valid[i] && (best < 0 || rho[i] > rho[best])) best = i;
  if (best < 0) return { lag: 0, rho: 0, psr: 0 };
  const excl = Math.round(0.5 * ENV_RATE);
  const { mean, std } = stats(rho, (i) => valid[i] === 1 && Math.abs(i - best) > excl);
  return { lag: (parabolicPeak(rho, best) - zero) / ENV_RATE, rho: rho[best], psr: (rho[best] - mean) / std };
}

function rms(s: Float32Array): number { let e = 0; for (let i = 0; i < s.length; i++) e += s[i] * s[i]; return Math.sqrt(e / Math.max(1, s.length)); }

/**
 * B's window around B position `centre` (in samples), read on A's clock:
 * sample i is B at centre + (i - half) / k, between samples by straight line.
 */
function readStretched(b: SoundReader, centre: number, half: number, k: number): Float32Array {
  if (k === 1 && Number.isInteger(centre)) return b.read(centre - half, 2 * half);
  const from = Math.floor(centre - half / k) - 1;
  const src = b.read(from, Math.ceil((2 * half) / k) + 4);
  const out = new Float32Array(2 * half);
  for (let i = 0; i < out.length; i++) {
    const x = centre + (i - half) / k - from;
    const j = Math.floor(x); const f = x - j;
    out[i] = src[j] * (1 - f) + (src[j + 1] ?? 0) * f;
  }
  return out;
}

/**
 * Fine lag of B on A around A's time `at`: B's window is compared with A's
 * window widened by `range` each side. `k` reads B on A's clock (a second
 * pass once the drift is known, so a drifting window does not smear the
 * peak). Null when either side is silent or the peak is not clear.
 */
export function fineLag(a: SoundReader, b: SoundReader, at: number, predicted: number, range: number, win = FINE_WIN_SEC, k = 1): { lag: number; psr: number } | null {
  const rate = a.rate;
  const half = Math.round((win / 2) * rate);
  const r = Math.max(8, Math.round(range * rate));
  const centre = k === 1 ? Math.round((at - predicted) * rate) : (at - predicted) * rate;
  const aStart = Math.round(at * rate) - half - r;
  if (centre - half / k < 0 || centre + half / k > b.length || aStart + 2 * half + 2 * r < 0 || aStart > a.length) return null;
  const bw = readStretched(b, centre, half, k);
  const aw = a.read(aStart, 2 * half + 2 * r);
  if (rms(bw) < 1e-4 || rms(aw) < 1e-4) return null;
  const { c, zero } = xcorr(aw, bw, { phat: true });
  // Only lags where B's window lies wholly inside A's.
  const lo = zero; const hi = zero + 2 * r;
  let best = lo;
  for (let i = lo; i <= hi; i++) if (c[i] > c[best]) best = i;
  const excl = Math.round(0.002 * rate);
  const { mean, std } = stats(c, (i) => i >= lo && i <= hi && Math.abs(i - best) > excl);
  const psr = (c[best] - mean) / std;
  if (psr < FINE_PSR_MIN) return null;
  // A sample at*rate matches B at centre + (at*rate - aStart - shift - half) / k.
  const shift = parabolicPeak(c, best) - zero;
  const matchB = centre + (at * rate - aStart - shift - half) / k;
  return { lag: at - matchB / rate, psr };
}

/** Least-squares line lag = a + b t; slope 0 when told so. */
function fitLine(pts: WindowResult[], withSlope: boolean): { a: number; b: number } {
  const n = pts.length;
  const mt = pts.reduce((s, p) => s + p.at, 0) / n;
  const ml = pts.reduce((s, p) => s + p.lag, 0) / n;
  if (!withSlope || n < 2) return { a: ml, b: 0 };
  let num = 0; let den = 0;
  for (const p of pts) { num += (p.at - mt) * (p.lag - ml); den += (p.at - mt) ** 2; }
  const b = den > 0 ? num / den : 0;
  return { a: ml - b * mt, b };
}

/** Drops the window furthest from the line until all agree (at least two kept). */
function agreeing(windows: WindowResult[]): { pts: WindowResult[]; a: number; b: number; spread: number } {
  let pts = windows.filter((w) => w.used);
  for (;;) {
    const span = pts.length ? Math.max(...pts.map((p) => p.at)) - Math.min(...pts.map((p) => p.at)) : 0;
    const { a, b } = fitLine(pts, pts.length >= 3 && span >= DRIFT_SPAN_SEC);
    const res = pts.map((p) => Math.abs(p.lag - (a + b * p.at)));
    const worst = res.indexOf(Math.max(...res, 0));
    const spread = Math.sqrt(res.reduce((s, x) => s + x * x, 0) / Math.max(1, res.length));
    if (pts.length <= 2 || res[worst] <= AGREE_SEC) {
      if (pts.length === 2 && Math.abs(pts[0].lag - pts[1].lag) > AGREE_SEC) return { pts: [], a, b, spread };
      return { pts, a, b, spread };
    }
    pts = pts.filter((_, i) => i !== worst);
  }
}

function windowTimes(from: number, to: number): number[] {
  const margin = FINE_WIN_SEC / 2 + FIRST_RANGE_SEC + 0.5;
  const lo = from + margin; const hi = to - margin;
  if (hi < lo) return hi + 2 * margin > lo ? [(from + to) / 2] : [];
  // At least three checks whenever the overlap holds them, then one every 45 s or so.
  const n = Math.min(MAX_WINDOWS, Math.max(Math.min(3, Math.floor((hi - lo) / FINE_WIN_SEC) + 1), Math.floor((hi - lo) / 45) + 1));
  return n === 1 ? [(lo + hi) / 2] : Array.from({ length: n }, (_, i) => lo + ((hi - lo) * i) / (n - 1));
}

/** The predicted lag at `at` from the windows used so far, and how far to search around it. */
function predict(done: WindowResult[], at: number, coarse: number): { lag: number; range: number } {
  const used = done.filter((w) => w.used);
  if (!used.length) return { lag: coarse, range: FIRST_RANGE_SEC };
  const { a, b } = fitLine(used, used.length >= 2 && Math.max(...used.map((u) => u.at)) - Math.min(...used.map((u) => u.at)) > 30);
  const near = Math.min(...used.map((u) => Math.abs(u.at - at)));
  return { lag: a + b * at, range: Math.min(1, 0.004 + 600e-6 * near) };
}

function confidenceOf(psr: number, used: number, spread: number): number {
  const c = 0.35 * Math.min(1, psr / (3 * COARSE_PSR_MIN)) + 0.45 * Math.min(1, used / 3) + 0.2 * Math.min(1, 0.0005 / Math.max(spread, 0.0005));
  return Math.round(c * 100) / 100;
}

/** The waveform fallback: the first minute of each file, and how clear its peak must be (GCC-PHAT, like the fine windows). */
const WAVE_SEC = 60;
const WAVE_PSR_MIN = 12;

/**
 * When the loudness envelopes cannot tell (a steady beat or regular gating repeats every fraction of a second, so many
 * lags match equally), the sounds themselves: GCC-PHAT of the first minute of each file, which is sharp wherever the
 * sound is not itself periodic. The fine windows that follow still have to agree, so a stray peak is not trusted.
 */
export function waveformLag(a: SoundReader, b: SoundReader): { lag: number; rho: number; psr: number } {
  const rate = a.rate;
  const n = Math.min(Math.round(WAVE_SEC * rate), a.length, b.length);
  const minOv = MIN_OVERLAP_SEC * rate;
  const none = { lag: 0, rho: 0, psr: 0 };
  if (n < minOv) return none;
  const aw = a.read(0, n); const bw = b.read(0, n);
  if (rms(aw) < 1e-4 || rms(bw) < 1e-4) return none;
  const { c, zero } = xcorr(aw, bw, { phat: true });
  const ok = (idx: number) => n - Math.abs(idx - zero) >= minOv;
  let best = -1;
  for (let i = 0; i < c.length; i++) if (ok(i) && (best < 0 || c[i] > c[best])) best = i;
  if (best < 0) return none;
  const excl = Math.round(0.002 * rate);
  const { mean, std } = stats(c, (i) => ok(i) && Math.abs(i - best) > excl);
  return { lag: (parabolicPeak(c, best) - zero) / rate, rho: 0, psr: (c[best] - mean) / std };
}

const NOT_FOUND = (coarse: PairResult['coarse'], reason: string, windows: WindowResult[] = []): PairResult =>
  ({ found: false, map: { start: 0, k: 1 }, driftPpm: 0, confidence: 0, coarse, windows, spread: 0, reason });

/** Drift found: every used window measured again with B read on A's clock, then the line again. */
function onClock(a: SoundReader, b: SoundReader, windows: WindowResult[], fit: ReturnType<typeof agreeing>): ReturnType<typeof agreeing> {
  const k = 1 / (1 - fit.b);
  for (const w of windows) {
    if (!w.used) continue;
    const got = fineLag(a, b, w.at, fit.a + fit.b * w.at, 0.004, FINE_WIN_SEC, k);
    if (got) { w.lag = got.lag; w.psr = got.psr; } else w.used = false;
  }
  const again = agreeing(windows);
  for (const w of windows) w.used = again.pts.includes(w);
  return again.pts.length >= 2 ? again : fit;
}

/** Where B sits on A, with its drift, or not found. Envelopes may be passed in when already made. */
export function measurePair(a: SoundReader, b: SoundReader, envs?: { a: Float64Array; b: Float64Array }, coarseKnown?: PairResult['coarse']): PairResult {
  let coarse = coarseKnown ?? coarseLag(envs?.a ?? envelope(a), envs?.b ?? envelope(b));
  if (coarse.psr < COARSE_PSR_MIN || coarse.rho < COARSE_RHO_MIN) {
    // Envelopes ambiguous: try the waveforms (waveformLag); the windows below must still agree. Confidence stays at the floor.
    const wave = waveformLag(a, b);
    if (wave.psr < WAVE_PSR_MIN) return NOT_FOUND(coarse, 'no shared sound');
    coarse = { lag: wave.lag, rho: coarse.rho, psr: COARSE_PSR_MIN };
  }
  const durA = a.length / a.rate; const durB = b.length / b.rate;
  const times = windowTimes(Math.max(0, coarse.lag), Math.min(durA, coarse.lag + durB));
  if (!times.length) return NOT_FOUND(coarse, 'too little overlap');
  const windows: WindowResult[] = [];
  for (const at of times) {
    const { lag, range } = predict(windows, at, coarse.lag);
    const got = fineLag(a, b, at, lag, range);
    windows.push(got ? { at, lag: got.lag, psr: got.psr, used: true } : { at, lag: Number.NaN, psr: 0, used: false });
  }
  const fit = agreeing(windows);
  const strongSingle = times.length === 1 && fit.pts.length === 1 && coarse.psr >= 2 * COARSE_PSR_MIN;
  if (fit.pts.length < 2 && !strongSingle) return NOT_FOUND(coarse, 'the checks did not agree', windows);
  for (const w of windows) w.used = fit.pts.includes(w);
  const final = fit.b !== 0 ? onClock(a, b, windows, fit) : fit;
  const k = 1 / (1 - final.b);
  return {
    found: true, map: { start: final.a * k, k }, driftPpm: Math.round((k - 1) * 1e7) / 10,
    confidence: confidenceOf(coarse.psr, final.pts.length, final.spread), coarse, windows, spread: final.spread,
  };
}

/** A then B: where `inner` (on mid) lands on `outer`'s base. */
export function compose(outer: Mapping, inner: Mapping): Mapping {
  return { start: outer.start + outer.k * inner.start, k: outer.k * inner.k };
}
export function invert(m: Mapping): Mapping {
  return { start: -m.start / m.k, k: 1 / m.k };
}
