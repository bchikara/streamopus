/**
 * Which stretches of the take a save cut or brought back (tracker
 * collab-coediting, phase 2), in SOURCE seconds. Sent with `edit:saved` so
 * the others' editors can mark the place in the saver's colour ("Maya cut
 * here"). Mirrors the range rules of frontend lib/edit/cutMerge.ts (where the
 * two sides' cuts are merged); checked by services/__checks__/edit-room-db.check.ts.
 */

export interface Range { from: number; to: number }
type ClipLike = { start?: unknown; end?: unknown; hold?: unknown; repeat?: unknown };

const EPS = 0.0005;
/** Stretches shorter than this are rounding, not a cut. */
const NOISE = 0.01;
/** At most this many ranges are sent per kind. */
const MAX_RANGES = 12;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const owns = (c: ClipLike) => typeof c.hold !== 'number' && c.repeat !== true;

/** The stretches the clips keep, sorted and joined. */
export function coverage(clips: unknown): Range[] {
  const list = (Array.isArray(clips) ? (clips as ClipLike[]) : [])
    .filter((c) => c && owns(c) && typeof c.start === 'number' && typeof c.end === 'number' && c.end > c.start)
    .map((c) => ({ from: c.start as number, to: c.end as number }))
    .sort((a, b) => a.from - b.from);
  const out: Range[] = [];
  for (const r of list) {
    const last = out[out.length - 1];
    if (last && r.from <= last.to + EPS) last.to = Math.max(last.to, r.to); else out.push({ ...r });
  }
  return out;
}

export function minus(a: Range[], b: Range[]): Range[] {
  const out: Range[] = [];
  for (const r of a) {
    let pieces: Range[] = [{ ...r }];
    for (const x of b) pieces = pieces.flatMap((p) => (x.to <= p.from || x.from >= p.to ? [p] : [{ from: p.from, to: x.from }, { from: x.to, to: p.to }]).filter((q) => q.to - q.from > NOISE));
    out.push(...pieces);
  }
  return out.map((r) => ({ from: r3(r.from), to: r3(r.to) }));
}

/** What a save cut and brought back, from the stored clips before it to those after it. */
export function cutRanges(before: unknown, after: unknown): { cut: Range[]; restored: Range[] } {
  const b = coverage(before), a = coverage(after);
  return { cut: minus(b, a).slice(0, MAX_RANGES), restored: minus(a, b).slice(0, MAX_RANGES) };
}
