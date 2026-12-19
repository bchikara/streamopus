/**
 * Snapping for timeline drags: an edge or playhead near a point worth landing
 * on (the playhead, a marker, another clip's edge) goes exactly there.
 * Checked by lib/edit/__checks__/doc.check.mjs.
 */

export interface Snapped { value: number; /** The point it landed on, when it snapped. */ to: number | null }

/** The nearest candidate within `within`, else the value as it is. */
export function snapTo(value: number, candidates: ReadonlyArray<number>, within: number): Snapped {
  let best: number | null = null;
  for (const c of candidates) {
    if (Math.abs(c - value) <= within && (best === null || Math.abs(c - value) < Math.abs(best - value))) best = c;
  }
  return best === null ? { value, to: null } : { value: best, to: best };
}
