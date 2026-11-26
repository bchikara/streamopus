/**
 * Fades for a music bed: it comes in over `FADE_MS` when started and goes
 * out over the same time when stopped, instead of cutting (radio beds, the
 * fade-in/out of Streamlabs and vMix audio inputs). Equal-power curves (sine
 * in, cosine out) so the level sounds even through the fade, the shape mixing
 * desks and DAWs use for music. A fade out starts from wherever the level is,
 * so stopping in the middle of a fade in does not jump.
 * Pure, so the curves are checkable.
 */

export const FADE_MS = 2000;

export type FadeDir = 'in' | 'out';

/** Gain at `tMs` into a fade of `durMs` (from 0 to 1 in, from 1 to 0 out). */
export function fadeGainAt(tMs: number, durMs: number, dir: FadeDir): number {
  const x = durMs <= 0 ? 1 : Math.min(1, Math.max(0, tMs / durMs));
  const g = dir === 'in' ? Math.sin((x * Math.PI) / 2) : Math.cos((x * Math.PI) / 2);
  // sin(pi) and cos(pi/2) are not exactly 0 or 1 in floating point.
  if (x >= 1) return dir === 'in' ? 1 : 0;
  return Math.min(1, Math.max(0, g));
}

/**
 * The fade as `points` gain values for Web Audio's setValueCurveAtTime, scaled
 * to start from `from` (a fade out from a half-done fade in starts at its level).
 */
export function fadeCurve(dir: FadeDir, from = dir === 'in' ? 0 : 1, points = 64): Float32Array {
  const n = Math.max(2, Math.floor(points));
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const g = fadeGainAt(i / (n - 1), 1, dir);
    out[i] = dir === 'in' ? from + (1 - from) * g : from * g;
  }
  return out;
}
