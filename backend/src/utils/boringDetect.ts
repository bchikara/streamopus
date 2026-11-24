import { ACTIVITY_PER_SEC } from './shotDetect';
import type { Silence } from './cleanupDetect';

/**
 * Long pauses where nothing happens: stretches where nobody speaks AND the
 * picture hardly changes (DaVinci Resolve's Boring Detector idea, narrowed:
 * Resolve flags long clips; this flags dead air inside a clip, the part a
 * viewer skips). Pure. The quiet stretches come from findSilences
 * (utils/cleanupDetect.ts) and the picture's change from each video track's
 * activity (utils/shotDetect.ts, services/trackShots.ts).
 *
 * A pan, a slide change or anybody moving is "something happening" and
 * breaks the stretch; a still slide, an empty chair or a frozen screen share
 * does not. Every item is a suggestion: the editor removes it or shortens it
 * to a beat, and either is an ordinary restorable cut.
 */

export const DEFAULT_MIN_BORING = 4;
/**
 * Picture this still or stiller counts as "nothing changes": 0.75 levels of
 * 255 of movement in a quarter second on the 64x36 analysis frames (activity
 * byte 6, grain taken out: utils/shotDetect.ts FrameScorer). Measured on
 * generated footage (shot-detect.check.ts): a still picture with heavy
 * grain reaches 0.38; the slowest pan in the check (20 px a second on a
 * 320 px frame, about 6% of the width a second) never goes under 1.0.
 */
export const STILL_LEVEL = 6;

export interface BoringOptions { minBoring?: number; keep?: number; duration: number }

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** True when every video track is still in activity slot `b` (a track that has ended shows a frozen last frame: still). */
function stillAt(tracks: ReadonlyArray<Uint8Array>, b: number): boolean {
  for (const t of tracks) if (b < t.length && t[b] > STILL_LEVEL) return false;
  return true;
}

/** Still stretches inside one quiet stretch, as [start, end] seconds. */
function stillRuns(tracks: ReadonlyArray<Uint8Array>, from: number, to: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  const first = Math.ceil(from * ACTIVITY_PER_SEC - 1e-6);
  const last = Math.floor(to * ACTIVITY_PER_SEC + 1e-6);
  let run = -1;
  for (let b = first; b <= last; b++) {
    const still = b < last && stillAt(tracks, b);
    if (still && run < 0) run = b;
    if (!still && run >= 0) {
      out.push([Math.max(from, run / ACTIVITY_PER_SEC), Math.min(to, b / ACTIVITY_PER_SEC)]);
      run = -1;
    }
  }
  return out;
}

/**
 * Stretches at least `minBoring` long where nobody speaks and no video track
 * moves. `quiet` are silences found with that same minimum and no pause
 * kept (their start..end is the whole quiet stretch). `cutStart..cutEnd`
 * leaves `keep` seconds, half a side (none at the very start or end).
 * A source with no picture has nothing to look at: no items.
 */
export function findBoring(quiet: ReadonlyArray<Pick<Silence, 'start' | 'end'>>, tracks: ReadonlyArray<Uint8Array>, opts: BoringOptions): Silence[] {
  if (tracks.length === 0) return [];
  const min = Math.max(1, opts.minBoring ?? DEFAULT_MIN_BORING);
  const keep = Math.max(0, opts.keep ?? 0);
  const out: Silence[] = [];
  for (const q of quiet) {
    if (q.end - q.start < min) continue;
    for (const [a, b] of stillRuns(tracks, q.start, q.end)) {
      if (b - a < min - 1e-6) continue;
      const cutStart = a <= 0.01 ? 0 : a + keep / 2;
      const cutEnd = b >= opts.duration - 0.01 ? opts.duration : b - keep / 2;
      if (cutEnd - cutStart < 0.05) continue;
      out.push({ id: `b-${Math.round(a * 1000)}`, start: round3(a), end: round3(b), cutStart: round3(cutStart), cutEnd: round3(cutEnd) });
    }
  }
  return out;
}
