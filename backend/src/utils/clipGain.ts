/**
 * The sound level of each clip over EDITED time: its volume, its fades in and out, and silence while
 * its sound is detached. One curve for the whole edit, made of straight lines between points, so the
 * preview can write it as Web Audio ramps and the export can multiply every sample by it, and both
 * hear the same thing.
 *
 * Where two clips of different level meet, the level moves from one to the other over 20 ms
 * (JOIN_RAMP_SEC each side of the cut, the length of the sound crossfade at a cut), so a change of
 * volume at a cut, or a clip whose sound starts or stops there, does not click.
 *
 * This file is the export's word for word copy of frontend/lib/edit/clipGain.ts (the preview's) and
 * the two are checked to agree (services/export/__checks__/export-clip-audio.check.ts). Change both together.
 */

export interface ClipSoundLike { volume?: number; fadeIn?: number; fadeOut?: number; detached?: boolean }
/** A clip as heard: where it plays in EDITED seconds and its sound settings. */
export interface GainPiece { from: number; to: number; audio?: ClipSoundLike }
/** [EDITED seconds, gain]. */
export type GainPoint = [number, number];

export const MAX_CLIP_VOLUME = 2;
export const MAX_CLIP_FADE_SEC = 30;
/** Half the level change at a cut between two clips of different level (20 ms in all). */
export const JOIN_RAMP_SEC = 0.01;

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const num = (v: unknown, dflt: number) => (typeof v === 'number' && Number.isFinite(v) ? v : dflt);

/** The level a clip's people are heard at: 0 while its sound is detached, else its volume (1 when not set). */
export function clipLevel(a: ClipSoundLike | undefined): number {
  if (!a) return 1;
  if (a.detached) return 0;
  return clamp(num(a.volume, 1), 0, MAX_CLIP_VOLUME);
}

/** The fades as heard in a clip `length` seconds long: each up to 30 s; when both together are longer than the clip they are shortened in proportion. */
export function fittedFades(a: ClipSoundLike | undefined, length: number): { fadeIn: number; fadeOut: number } {
  const fi = clamp(num(a?.fadeIn, 0), 0, MAX_CLIP_FADE_SEC);
  const fo = clamp(num(a?.fadeOut, 0), 0, MAX_CLIP_FADE_SEC);
  const len = Math.max(0, length);
  if (fi + fo <= len || fi + fo === 0) return { fadeIn: fi, fadeOut: fo };
  const k = len / (fi + fo);
  return { fadeIn: fi * k, fadeOut: fo * k };
}

/** True when some clip's sound is not plain (another volume, a fade, detached): only then is there a curve at all. */
export function changesSound(pieces: ReadonlyArray<GainPiece>): boolean {
  return pieces.some((p) => { const f = fittedFades(p.audio, p.to - p.from); return clipLevel(p.audio) !== 1 || f.fadeIn > 0 || f.fadeOut > 0; });
}

/** The level `t` seconds into the edit inside one clip (no smoothing at its edges). */
function pieceValue(p: GainPiece, t: number): number {
  const level = clipLevel(p.audio);
  const f = fittedFades(p.audio, p.to - p.from);
  let g = level;
  if (f.fadeIn > 0) g *= clamp((t - p.from) / f.fadeIn, 0, 1);
  if (f.fadeOut > 0) g *= clamp((p.to - t) / f.fadeOut, 0, 1);
  return g;
}

/** One clip's corners. */
function piecePoints(p: GainPiece): GainPoint[] {
  const level = clipLevel(p.audio);
  const f = fittedFades(p.audio, p.to - p.from);
  const out: GainPoint[] = [[p.from, pieceValue(p, p.from)]];
  if (f.fadeIn > 0) out.push([p.from + f.fadeIn, pieceValue(p, p.from + f.fadeIn)]);
  if (f.fadeOut > 0 && p.to - f.fadeOut > p.from + f.fadeIn + 1e-9) out.push([p.to - f.fadeOut, level]);
  out.push([p.to, pieceValue(p, p.to)]);
  return out.filter((pt, i) => i === 0 || pt[0] > out[i - 1][0] + 1e-9 || i === out.length - 1);
}

/**
 * The curve for clips in playback order (each starting where the one before ends). Empty when no
 * clip changes its sound: then every gain is 1 and nothing needs doing.
 */
export function gainPoints(pieces: ReadonlyArray<GainPiece>): GainPoint[] {
  if (!changesSound(pieces)) return [];
  const per = pieces.filter((p) => p.to > p.from).map((p) => ({ p, pts: piecePoints(p) }));
  for (let i = 0; i + 1 < per.length; i++) {
    const a = per[i];
    const b = per[i + 1];
    const end = a.pts[a.pts.length - 1][1];
    const start = b.pts[0][1];
    if (Math.abs(end - start) < 1e-9) { b.pts = b.pts.slice(1); continue; }
    const h = Math.min(JOIN_RAMP_SEC, (a.p.to - a.p.from) / 2, (b.p.to - b.p.from) / 2);
    const cutA = a.p.to - h;
    const cutB = b.p.from + h;
    a.pts = [...a.pts.filter((pt) => pt[0] < cutA - 1e-9), [cutA, pieceValue(a.p, cutA)]];
    b.pts = [[cutB, pieceValue(b.p, cutB)], ...b.pts.filter((pt) => pt[0] > cutB + 1e-9)];
  }
  return per.flatMap((x) => x.pts);
}

/** The gain at `t` on a curve (1 when there is no curve; the first or last level outside it). */
export function gainOn(points: ReadonlyArray<GainPoint>, t: number): number {
  const n = points.length;
  if (n === 0) return 1;
  if (t <= points[0][0]) return points[0][1];
  if (t >= points[n - 1][0]) return points[n - 1][1];
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (points[mid][0] <= t) lo = mid; else hi = mid; }
  const [t0, g0] = points[lo];
  const [t1, g1] = points[hi];
  return t1 - t0 < 1e-12 ? g1 : g0 + ((g1 - g0) * (t - t0)) / (t1 - t0);
}

/** A detached clip sound's own curve: its volume shaped by linear fades, `at` to `at + length` seconds (silence outside). */
export function rowPoints(at: number, length: number, volume: number, fadeIn = 0, fadeOut = 0): GainPoint[] {
  return piecePoints({ from: at, to: at + Math.max(0, length), audio: { volume, fadeIn, fadeOut } });
}

/** Decibels for a level (for labels): -inf shown by the caller. */
export const levelDb = (v: number) => (v > 0 ? 20 * Math.log10(v) : -Infinity);
