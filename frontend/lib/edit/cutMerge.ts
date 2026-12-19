/**
 * Two people cutting one edit at the same time (tracker collab-coediting,
 * phase 2). Phase 1 treated the clip list as one value, so the second save
 * lost: the last writer won the whole cut list. Here a side's changes to the
 * clips are read as OPERATIONS on the take (source seconds), then replayed on
 * top of the other side's clips:
 *
 * - cut [a, b]: no kept clip plays that stretch any more (a delete, a trim, a
 *   ripple delete from the transcript all come down to this);
 * - restore [a, b]: a stretch that was cut plays again (an undo, a trim
 *   pulled back out);
 * - set: a clip's own settings (speed, reverse, its sound, ...);
 * - order: clips moved;
 * - freeze frames, gaps and repeats (no stretch of their own): added,
 *   removed or changed by id.
 *
 * The rules when both touched the same stretch, so the result is predictable:
 * both cut overlapping stretches: everything either cut goes (named in
 * `overlaps`, so the editor can say "you both cut here"); a cut beats a
 * settings change on what it removes; both changed the same setting of the
 * same stretch differently, or both moved clips: the saved side (`kept`)
 * wins and it is a conflict, offered back with "Use mine".
 *
 * Pure, no imports, so the backend can mirror the range rules
 * (backend utils/cutRanges.ts). Checked by __checks__/cut-merge.check.mjs.
 * Model: Google Docs' operational rebasing (replay my ops on the server's
 * state), at the grain of stretches of the take, not characters.
 */

export interface Range { from: number; to: number }
type Clip = { id: string; start: number; end: number; hold?: number; repeat?: boolean; reverse?: boolean; speed?: number } & Record<string, unknown>;
export interface ClipMerge { clips: Clip[]; conflict: boolean; took: boolean; overlaps: Range[] }

const EPS = 0.0005;
/** Shorter pieces are dropped (the server's MIN_CLIP_SEC). */
const MIN = 0.05;
/** Stretches shorter than this are rounding, not a cut. */
const NOISE = 0.01;
const SLOT = 100000;
const OWN_KEYS = new Set(['id', 'start', 'end']);
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** True for a clip that keeps a stretch of the take (not a freeze, gap or repeat). */
export const ownsStretch = (c: { hold?: unknown; repeat?: unknown }): boolean => typeof c.hold !== 'number' && c.repeat !== true;

function stable(v: unknown): string {
  if (v === undefined) return 'u';
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(',')}}`;
}
const same = (a: unknown, b: unknown) => stable(a) === stable(b);

/** The stretches of the take the clips keep, sorted and joined. */
export function coverage(clips: ReadonlyArray<{ start: number; end: number; hold?: unknown; repeat?: unknown }>): Range[] {
  const list = clips.filter(ownsStretch).map((c) => ({ from: c.start, to: c.end })).filter((r) => r.to > r.from).sort((a, b) => a.from - b.from);
  const out: Range[] = [];
  for (const r of list) {
    const last = out[out.length - 1];
    if (last && r.from <= last.to + EPS) last.to = Math.max(last.to, r.to); else out.push({ ...r });
  }
  return out;
}

/** What of `a` is not in `b` (both sorted, joined). */
export function minus(a: Range[], b: Range[]): Range[] {
  const out: Range[] = [];
  for (const r of a) {
    let pieces: Range[] = [{ ...r }];
    for (const x of b) pieces = pieces.flatMap((p) => (x.to <= p.from || x.from >= p.to ? [p] : [{ from: p.from, to: x.from }, { from: x.to, to: p.to }]).filter((q) => q.to - q.from > NOISE));
    out.push(...pieces);
  }
  return out.map((r) => ({ from: r3(r.from), to: r3(r.to) }));
}

export function intersect(a: Range[], b: Range[]): Range[] {
  const out: Range[] = [];
  for (const x of a) for (const y of b) { const from = Math.max(x.from, y.from), to = Math.min(x.to, y.to); if (to - from > NOISE) out.push({ from: r3(from), to: r3(to) }); }
  return out;
}

/** The stretches of the take one side cut and brought back, from `before` to `after`. */
export function cutRanges(before: ReadonlyArray<Clip>, after: ReadonlyArray<Clip>): { cut: Range[]; restored: Range[] } {
  const b = coverage(before), a = coverage(after);
  return { cut: minus(b, a), restored: minus(a, b) };
}

let counter = 0;
const pieceId = () => `m${Date.now().toString(36)}${(counter++).toString(36)}`;

/** A piece of a clip: its fades stay only on the edge it still has. */
function piece(c: Clip, start: number, end: number, id: string, keepsStart: boolean, keepsEnd: boolean): Clip {
  const out: Clip = { ...c, id, start: r3(start), end: r3(end) };
  const audio = c.audio as Record<string, unknown> | undefined;
  if (audio && (!keepsStart || !keepsEnd)) {
    const a = { ...audio };
    // A reversed clip plays from its end: its first edge is the take's later one.
    const [inEdge, outEdge] = c.reverse ? [keepsEnd, keepsStart] : [keepsStart, keepsEnd];
    if (!inEdge) delete a.fadeIn;
    if (!outEdge) delete a.fadeOut;
    if (Object.keys(a).length) out.audio = a; else delete out.audio;
  }
  return out;
}

/** Removes a stretch from every clip that keeps it. */
function applyCut(clips: Clip[], r: Range): Clip[] {
  const out: Clip[] = [];
  for (const c of clips) {
    if (!ownsStretch(c) || c.end <= r.from + EPS || c.start >= r.to - EPS) { out.push(c); continue; }
    const head = r.from - c.start >= MIN ? piece(c, c.start, r.from, c.id, true, false) : null;
    const tail = c.end - r.to >= MIN ? piece(c, r.to, c.end, head ? pieceId() : c.id, false, true) : null;
    const parts = [head, tail].filter((p): p is Clip => p !== null);
    out.push(...(c.reverse ? parts.reverse() : parts));
  }
  return out;
}

const slotOf = (t: number) => Math.floor(t / SLOT);

/** Brings a stretch back: an edge clip grows into it, or it comes back as a clip of its own where the take puts it. */
function applyRestore(clips: Clip[], r: Range, like: Clip | undefined, used: Set<string>): Clip[] {
  const out = clips.slice();
  for (const m of minus([r], coverage(out))) {
    const plainLike = !like || (!like.reverse && (like.speed ?? 1) === 1);
    const before = out.findIndex((c) => ownsStretch(c) && !c.reverse && (c.speed ?? 1) === 1 && Math.abs(c.end - m.from) < EPS);
    const after = out.findIndex((c) => ownsStretch(c) && !c.reverse && (c.speed ?? 1) === 1 && Math.abs(c.start - m.to) < EPS);
    if (plainLike && before >= 0) { out[before] = { ...out[before], end: m.to }; continue; }
    if (plainLike && after >= 0) { out[after] = { ...out[after], start: m.from }; continue; }
    const id = like && !used.has(like.id) && !out.some((c) => c.id === like.id) ? like.id : pieceId();
    used.add(id);
    const made: Clip = { ...(like ?? {}), id, start: m.from, end: m.to };
    const own = out.map((c, i) => ({ c, i })).filter(({ c }) => ownsStretch(c) && slotOf(c.start) === slotOf(m.from));
    const prev = own.filter(({ c }) => c.end <= m.from + EPS).pop();
    const next = own.find(({ c }) => c.start >= m.to - EPS);
    const at = prev ? prev.i + 1 : next ? next.i : out.length;
    out.splice(at, 0, made);
  }
  return out;
}

/** Settings one side changed on its clips (by id), applied to whatever of that stretch the other side still keeps. */
function applySets(result: Clip[], base: Clip[], incoming: Clip[]): { clips: Clip[]; conflict: boolean; took: boolean } {
  let conflict = false, took = false;
  const inc = new Map(incoming.map((c) => [c.id, c]));
  const out = result.map((c) => ({ ...c }));
  for (const b of base.filter(ownsStretch)) {
    const i = inc.get(b.id);
    if (!i || !ownsStretch(i)) continue;
    const keys = [...new Set([...Object.keys(b), ...Object.keys(i)])].filter((k) => !OWN_KEYS.has(k) && !same(b[k], i[k]));
    if (!keys.length) continue;
    for (const c of out) {
      if (!ownsStretch(c) || c.start < b.start - EPS || c.end > b.end + EPS) continue;
      for (const k of keys) {
        if (same(c[k], i[k])) continue;
        if (!same(c[k], b[k])) { conflict = true; continue; }
        if (i[k] === undefined) delete c[k]; else c[k] = i[k];
        took = true;
      }
    }
  }
  return { clips: out, conflict, took };
}

/** Freeze frames, gaps and repeats, by id. */
function applyLoose(result: Clip[], base: Clip[], incoming: Clip[]): { clips: Clip[]; conflict: boolean; took: boolean } {
  let out = result.slice(), conflict = false, took = false;
  const b = new Map(base.filter((c) => !ownsStretch(c)).map((c) => [c.id, c]));
  const inc = incoming.filter((c) => !ownsStretch(c));
  for (const [id, was] of b) {
    if (inc.some((c) => c.id === id)) continue;
    const k = out.find((c) => c.id === id);
    if (!k) continue;
    if (same(k, was)) { out = out.filter((c) => c.id !== id); took = true; } else conflict = true;
  }
  for (const c of inc) {
    const was = b.get(c.id), k = out.findIndex((x) => x.id === c.id);
    if (was && same(was, c)) continue;
    if (k >= 0) {
      if (same(out[k], c)) continue;
      if (was && same(out[k], was)) { out[k] = c; took = true; } else conflict = true;
      continue;
    }
    if (was) continue; // they changed it, we removed it: removed
    const prevId = incoming[incoming.indexOf(c) - 1]?.id;
    const at = prevId ? out.findIndex((x) => x.id === prevId) + 1 : 0;
    out.splice(at > 0 ? at : prevId ? out.length : 0, 0, c);
    took = true;
  }
  return { clips: out, conflict, took };
}

/** The order of the clips both lists have, by id. */
const orderOf = (list: Clip[], ids: Set<string>) => list.map((c) => c.id).filter((id) => ids.has(id));
function reordered(base: Clip[], side: Clip[]): boolean {
  const inBoth = new Set(side.map((c) => c.id).filter((id) => base.some((c) => c.id === id)));
  return orderOf(base, inBoth).join() !== orderOf(side, inBoth).join();
}

/** Puts `result` in `incoming`'s order; clips it does not know follow the clip before them. */
function reorder(result: Clip[], incoming: Clip[]): Clip[] {
  const rank = new Map(incoming.map((c, i) => [c.id, i]));
  let last = -1;
  const keyed = result.map((c, i) => {
    const r = rank.get(c.id);
    last = r !== undefined ? r : last + 1e-6 * (i + 1);
    return { c, k: last, i };
  });
  return keyed.sort((a, b) => a.k - b.k || a.i - b.i).map((x) => x.c);
}

/**
 * Merges `incoming`'s clip changes since `base` into `kept` (the saved side).
 * Only called when both changed the clips; see the rules at the top.
 */
export function mergeClips(baseIn: unknown, keptIn: unknown, incomingIn: unknown): ClipMerge {
  const list = (v: unknown) => (Array.isArray(v) ? (v as Clip[]) : []);
  const base = list(baseIn), kept = list(keptIn), incoming = list(incomingIn);
  const mine = cutRanges(base, incoming), theirs = cutRanges(base, kept);
  let clips = kept.slice();
  for (const r of mine.cut) clips = applyCut(clips, r);
  const used = new Set<string>();
  for (const r of mine.restored) {
    const like = incoming.find((c) => ownsStretch(c) && c.start < r.to - EPS && c.end > r.from + EPS);
    clips = applyRestore(clips, r, like, used);
  }
  const sets = applySets(clips, base, incoming);
  const loose = applyLoose(sets.clips, base, incoming);
  clips = loose.clips;
  let conflict = sets.conflict || loose.conflict;
  if (reordered(base, incoming)) {
    if (reordered(base, kept)) conflict = true; else clips = reorder(clips, incoming);
  }
  // An edit keeps at least one part of the take: a merge that would leave nothing keeps the saved side.
  if (!clips.some((c) => ownsStretch(c) || c.gap !== true)) return { clips: kept, conflict: true, took: false, overlaps: [] };
  const took = !same(clips, kept);
  // A replay of what the saved side already has (a save whose answer was lost) is not "you both cut here".
  return { clips, conflict, took, overlaps: took ? intersect(mine.cut, theirs.cut) : [] };
}
