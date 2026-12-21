/**
 * Picks thumbnail frames without AI (pure; checked on generated footage by
 * services/thumbnails/__checks__/thumb-frames.check.ts). Each sample is two
 * small RGB frames a fifth of a second apart, read by ffmpeg
 * (services/thumbnails/frames.ts). What makes a good cover frame, in the
 * order YouTube's own auto-thumbnail and creators' advice rank it:
 * - sharp: variance of the Laplacian of the brightness (the standard blur
 *   measure; a soft or out-of-focus frame has few strong edges);
 * - a face in view: share of skin-coloured pixels (YCbCr skin box), weighted
 *   to the upper middle where a head sits; a proxy, not a face detector;
 * - well exposed: mean brightness near the middle, few clipped pixels;
 * - still: little change between the pair (motion blur, mid-gesture);
 * - not on a cut: the pair straddling a shot change, or a stored cut within
 *   half a second, is pushed down hard (half of one shot, half of another);
 * - someone talking: a sample inside a stretch of speech is a small bonus
 *   (the speaker is on camera and animated, not waiting).
 * Blank frames (black, a flat colour) are dropped.
 */

export const SAMPLE_W = 192;
export const SAMPLE_H = 108;
export const SAMPLE_BYTES = SAMPLE_W * SAMPLE_H * 3;
/** Seconds between the two frames of a sample. */
export const PAIR_GAP_SEC = 0.2;
export const TOP_N = 6;

export interface FrameStats {
  /** Variance of the Laplacian of brightness. */
  sharpness: number;
  /** Mean brightness 0..255. */
  brightness: number;
  /** Share of pixels at 0-8 or 247-255. */
  clipped: number;
  /** Spread of brightness (standard deviation); a blank frame is near 0. */
  spread: number;
  /** Weighted share of skin-coloured pixels, 0..1. */
  skin: number;
}

export interface Sample { t: number; stats: FrameStats; /** Mean brightness change to the pair frame, 0..255; null with one frame. */ motion: number | null }

export interface ScoreContext {
  /** Shot changes, seconds on the same clock as the samples. */
  cuts?: readonly number[];
  /** Stretches of speech, seconds on the same clock. */
  talks?: ReadonlyArray<{ start: number; end: number }>;
}

export type Reason = 'sharp' | 'face' | 'exposed' | 'still' | 'talking';
export interface Candidate { t: number; score: number; reasons: Reason[] }

const luma = (px: Uint8Array, i: number): number => 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];

/** Brightness plane of an RGB frame. */
export function lumaPlane(rgb: Uint8Array, w = SAMPLE_W, h = SAMPLE_H): Float32Array {
  const out = new Float32Array(w * h);
  for (let p = 0; p < w * h; p++) out[p] = luma(rgb, p * 3);
  return out;
}

/** Variance of the 4-neighbour Laplacian (inner pixels). */
export function laplacianVariance(y: Float32Array, w = SAMPLE_W, h = SAMPLE_H): number {
  let sum = 0, sq = 0, n = 0;
  for (let r = 1; r < h - 1; r++) {
    for (let c = 1; c < w - 1; c++) {
      const i = r * w + c;
      const v = y[i - 1] + y[i + 1] + y[i - w] + y[i + w] - 4 * y[i];
      sum += v; sq += v * v; n++;
    }
  }
  if (!n) return 0;
  const mean = sum / n;
  return sq / n - mean * mean;
}

/** YCbCr skin box (Chai and Ngan), on 8-bit values. */
export function isSkin(r: number, g: number, b: number): boolean {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return y > 45 && cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173;
}

/** Weight of a pixel for the face proxy: highest in the upper middle of the frame. */
function faceWeight(r: number, c: number, w: number, h: number): number {
  const dx = Math.abs(c / w - 0.5) * 2;
  const dy = Math.abs(r / h - 0.4) * 2;
  return Math.max(0, 1 - 0.6 * dx - 0.5 * dy);
}

export function frameStats(rgb: Uint8Array, w = SAMPLE_W, h = SAMPLE_H): FrameStats {
  const y = lumaPlane(rgb, w, h);
  let sum = 0, sq = 0, clipped = 0, skinW = 0, totalW = 0;
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      const p = r * w + c;
      const v = y[p];
      sum += v; sq += v * v;
      if (v <= 8 || v >= 247) clipped++;
      const wt = faceWeight(r, c, w, h);
      totalW += wt;
      if (wt > 0 && isSkin(rgb[p * 3], rgb[p * 3 + 1], rgb[p * 3 + 2])) skinW += wt;
    }
  }
  const n = w * h;
  const mean = sum / n;
  return {
    sharpness: laplacianVariance(y, w, h), brightness: mean, clipped: clipped / n,
    spread: Math.sqrt(Math.max(0, sq / n - mean * mean)), skin: totalW ? skinW / totalW : 0,
  };
}

/** Mean absolute brightness difference of two RGB frames, 0..255. */
export function motionBetween(a: Uint8Array, b: Uint8Array, w = SAMPLE_W, h = SAMPLE_H): number {
  let s = 0;
  for (let p = 0; p < w * h; p++) s += Math.abs(luma(a, p * 3) - luma(b, p * 3));
  return s / (w * h);
}

/** Reads one sample (one or two frames back to back) from ffmpeg's raw output. */
export function sampleFrom(t: number, raw: Uint8Array): Sample | null {
  if (raw.length < SAMPLE_BYTES) return null;
  const first = raw.subarray(0, SAMPLE_BYTES);
  const second = raw.length >= 2 * SAMPLE_BYTES ? raw.subarray(SAMPLE_BYTES, 2 * SAMPLE_BYTES) : null;
  return { t, stats: frameStats(first), motion: second ? motionBetween(first, second) : null };
}

/** Pair change above this is a shot change between the two frames, not movement. */
export const PAIR_CUT = 38;
const CUT_NEAR_SEC = 0.5;

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/** Exposure, 0..1: best between brightness 70 and 180, less with clipped pixels. */
function exposureScore(s: FrameStats): number {
  const b = s.brightness;
  const base = b < 70 ? b / 70 : b > 180 ? Math.max(0, 1 - (b - 180) / 75) : 1;
  return clamp01(base - Math.max(0, s.clipped - 0.05) * 2);
}

interface Parts { sharp: number; face: number; exposed: number; still: number; talking: boolean; nearCut: boolean; blank: boolean }

function partsOf(s: Sample, maxLogSharp: number, ctx: ScoreContext): Parts {
  const sharp = maxLogSharp > 0 ? Math.log1p(s.stats.sharpness) / maxLogSharp : 0;
  const motion = s.motion ?? 0;
  const nearCut = motion >= PAIR_CUT || (ctx.cuts ?? []).some((c) => Math.abs(c - s.t) < CUT_NEAR_SEC);
  return {
    sharp: clamp01(sharp), face: clamp01(s.stats.skin / 0.12), exposed: exposureScore(s.stats),
    still: clamp01(1 - motion / 20), talking: (ctx.talks ?? []).some((k) => s.t >= k.start && s.t <= k.end),
    nearCut, blank: s.stats.spread < 6,
  };
}

/** One sample's score 0..100 and why it stands out. */
export function scoreSample(s: Sample, maxLogSharp: number, ctx: ScoreContext = {}): Candidate {
  const p = partsOf(s, maxLogSharp, ctx);
  let score = 0.38 * p.sharp + 0.2 * p.face + 0.17 * p.exposed + 0.15 * p.still + (p.talking ? 0.1 : 0);
  if (p.nearCut) score -= 0.5;
  if (p.blank) score -= 0.8;
  const reasons: Reason[] = [];
  if (p.sharp >= 0.85) reasons.push('sharp');
  if (p.face >= 0.5) reasons.push('face');
  if (p.exposed >= 0.9) reasons.push('exposed');
  if (p.still >= 0.85) reasons.push('still');
  if (p.talking) reasons.push('talking');
  return { t: s.t, score: Math.round(clamp01(score) * 1000) / 10, reasons };
}

/** Every sample scored, best first. */
export function rankSamples(samples: readonly Sample[], ctx: ScoreContext = {}): Candidate[] {
  const maxLogSharp = Math.max(0, ...samples.map((s) => Math.log1p(s.stats.sharpness)));
  return samples.map((s) => scoreSample(s, maxLogSharp, ctx)).sort((a, b) => b.score - a.score || a.t - b.t);
}

/** The best `n` with at least `minGapSec` between any two, so the six are six different moments. */
export function pickTop(ranked: readonly Candidate[], n = TOP_N, minGapSec = 2): Candidate[] {
  const out: Candidate[] = [];
  for (const c of ranked) {
    if (out.length >= n) break;
    if (out.every((o) => Math.abs(o.t - c.t) >= minGapSec)) out.push(c);
  }
  return out;
}

/** Where to sample a range: `count` evenly spaced times, kept off the very start and end (fades, slates). */
export function sampleTimes(startSec: number, endSec: number, count: number): number[] {
  const len = endSec - startSec;
  if (!(len > 0)) return [];
  const edge = Math.min(1.5, len * 0.04);
  const from = startSec + edge;
  const to = endSec - edge - PAIR_GAP_SEC;
  if (to <= from) return [Math.max(startSec, (startSec + endSec) / 2 - PAIR_GAP_SEC)];
  const n = Math.max(1, Math.min(count, Math.floor((to - from) / 0.5) + 1));
  return Array.from({ length: n }, (_, i) => Math.round((from + ((to - from) * (i + 0.5)) / n) * 1000) / 1000);
}

/**
 * A take's poster (Library and Today thumbnail, the player's poster) must not
 * be black: takes can open on seconds of black while cameras start. Mean
 * brightness under this, or a flat frame, counts as black.
 */
export const DARK_LUMA = 24;

export const isDarkFrame = (s: Pick<FrameStats, 'brightness' | 'spread'>): boolean => s.brightness < DARK_LUMA || s.spread < 6;

/**
 * Where to look for a poster frame, in order: about 10% in (past the camera
 * start, still the opening), then a quarter, half and three quarters, then 1 s
 * and the first frame for clips too short to seek into. Unknown length: 1 s, 0.
 */
export function posterTimes(durationSec: number): number[] {
  if (!(durationSec > 0)) return [1, 0];
  const last = Math.max(0, durationSec - 0.25);
  const at = [0.1, 0.25, 0.5, 0.75].map((f) => Math.min(last, Math.round(durationSec * f * 1000) / 1000));
  return [...new Set([...at, Math.min(1, last), 0])];
}
