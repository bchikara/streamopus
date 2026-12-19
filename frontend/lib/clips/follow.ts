/**
 * Follow the speaker in the clip review: where the crop sits at a moment of
 * the take. The server works out the keys (backend utils/clipFollow.ts, from
 * who talks when and where they sit) and the renderer writes the same
 * smoothstep curve into ffmpeg, so the preview moves exactly as the file will.
 * Checked by lib/clips/__checks__/follow.check.mjs against the same numbers
 * as the backend's clip-follow check.
 */

/** [SOURCE seconds, crop position 0..1]. */
export type CropKey = [number, number];

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const ease = (u: number) => { const v = clamp01(u); return v * v * (3 - 2 * v); };

/** Crop position at a time: held before the first key and after the last, smoothstep between two. */
export function biasAt(keys: ReadonlyArray<CropKey>, t: number, fallback = 0.5): number {
  if (keys.length === 0) return fallback;
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 0; i < keys.length - 1; i++) {
    const [t0, b0] = keys[i];
    const [t1, b1] = keys[i + 1];
    if (t < t1) return b0 + (b1 - b0) * (t1 > t0 ? ease((t - t0) / (t1 - t0)) : 1);
  }
  return keys[keys.length - 1][1];
}

/** True when the crop moves at all between `startSec` and `endSec`. */
export function movesWithin(keys: ReadonlyArray<CropKey>, startSec: number, endSec: number): boolean {
  if (keys.length < 2) return false;
  const first = biasAt(keys, startSec);
  return Math.abs(biasAt(keys, endSec) - first) > 1e-3 || keys.some((k) => k[0] > startSec && k[0] < endSec && Math.abs(k[1] - first) > 1e-3);
}

/** What the review shows about Follow the speaker for this take. */
export interface FollowInfo {
  from: 'speakers' | 'faces' | 'none';
  people: number;
  available: boolean;
  /** Per narrow shape ('9:16', '1:1', '4:5'), SOURCE seconds. */
  keys: Partial<Record<string, CropKey[]>>;
}
