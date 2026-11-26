/**
 * Compare two edits of the same take, part by part (the version Compare view,
 * components/tape/edit/versions/ComparePanel.tsx): which stretches of the
 * take one plays and the other does not (cut, or brought back / added), and
 * which stretches both play but in another order (moved). GitHub's diff
 * summary ("12 cuts, 3 restored, 1 min 40 s shorter") and its per-hunk revert
 * ("Restore this part") come from here. Everything is worked out in SOURCE
 * time, so it does not matter where a part plays in either edit.
 * Pure; checked by lib/edit/__checks__/version-compare.check.mjs.
 */

import { MIN_CLIP_SEC, ownsTake, round3, sourceToEdited, spans, spoken, totalLength, type EditDoc } from './doc';
import { offsetAt } from './clipTime';
import { cutsOf, restoreRange } from './text';

export interface Stretch { start: number; end: number }
/** Where a stretch plays in an edit, EDITED seconds. */
export type Played = [number, number];
/**
 * `removed`: played before, not after. `added`: played after, not before (brought back, or from an added source).
 * `moved`: played in both, in another order. `before` / `after`: where it plays in each (empty where it does not).
 */
export interface RangeChange { kind: 'removed' | 'added' | 'moved'; start: number; end: number; before: Played[]; after: Played[]; length: number }
export interface RangeDiff { removed: RangeChange[]; added: RangeChange[]; moved: RangeChange[]; lengthBefore: number; lengthAfter: number }

const EPS = 0.0005;

/** The stretches of the take (and of added sources) an edit plays, merged, in source order. */
export function keptStretches(doc: EditDoc): Stretch[] {
  const sorted = doc.clips.filter(ownsTake).map((c) => ({ start: c.start, end: c.end })).sort((a, b) => a.start - b.start);
  const out: Stretch[] = [];
  for (const s of sorted) {
    const last = out[out.length - 1];
    if (last && s.start <= last.end + EPS) last.end = Math.max(last.end, s.end);
    else out.push({ ...s });
  }
  return out;
}

/** The parts of `a` that `b` does not cover, at least the shortest clip long (rounding slivers are not changes). */
export function subtract(a: ReadonlyArray<Stretch>, b: ReadonlyArray<Stretch>): Stretch[] {
  const out: Stretch[] = [];
  for (const s of a) {
    let at = s.start;
    for (const x of b) {
      if (x.end <= at + EPS || x.start >= s.end - EPS) continue;
      if (x.start - at >= MIN_CLIP_SEC) out.push({ start: round3(at), end: round3(x.start) });
      at = Math.max(at, x.end);
    }
    if (s.end - at >= MIN_CLIP_SEC) out.push({ start: round3(at), end: round3(s.end) });
  }
  return out;
}

/** Where a stretch of source time plays in an edit, in edited order. */
export function playedAt(doc: EditDoc, s: Stretch): Played[] {
  const out: Played[] = [];
  for (const sp of spans(doc)) {
    if (!ownsTake(sp.clip)) continue;
    const lo = Math.max(s.start, sp.clip.start);
    const hi = Math.min(s.end, sp.clip.end);
    if (hi - lo <= EPS) continue;
    const a = offsetAt(sp.clip, lo) ?? 0;
    const b = offsetAt(sp.clip, hi) ?? 0;
    out.push([round3(sp.from + Math.min(a, b)), round3(sp.from + Math.max(a, b))]);
  }
  return out.sort((x, y) => x[0] - y[0]);
}

const lengthOf = (p: Played[]) => round3(p.reduce((sum, [a, b]) => sum + (b - a), 0));

interface Piece { start: number; end: number; posA: number; posB: number }

/** The stretches both edits play, cut wherever a clip of either edit starts or ends, with where each plays. */
function commonPieces(a: EditDoc, b: EditDoc): Piece[] {
  const own = (d: EditDoc) => spans(d).filter((s) => ownsTake(s.clip)).sort((x, y) => x.clip.start - y.clip.start);
  const sa = own(a);
  const sb = own(b);
  const out: Piece[] = [];
  let j = 0;
  for (const x of sa) {
    while (j < sb.length && sb[j].clip.end <= x.clip.start + EPS) j++;
    for (let k = j; k < sb.length && sb[k].clip.start < x.clip.end - EPS; k++) {
      const y = sb[k];
      const lo = Math.max(x.clip.start, y.clip.start);
      const hi = Math.min(x.clip.end, y.clip.end);
      if (hi - lo <= EPS) continue;
      const pa = x.from + Math.min(offsetAt(x.clip, lo) ?? 0, offsetAt(x.clip, hi) ?? 0);
      const pb = y.from + Math.min(offsetAt(y.clip, lo) ?? 0, offsetAt(y.clip, hi) ?? 0);
      out.push({ start: lo, end: hi, posA: pa, posB: pb });
    }
  }
  return out.sort((p, q) => p.posA - q.posA);
}

/**
 * The pieces that stayed in order: the heaviest (by length) run whose order after matches the order before.
 * Everything else moved. Keeping the longest material in place means moving one short answer to the front
 * reads as "that answer moved", not "everything else moved".
 */
function inOrder(pieces: ReadonlyArray<Piece>): Set<number> {
  const n = pieces.length;
  const best = new Float64Array(n);
  const prev = new Int32Array(n).fill(-1);
  let top = -1;
  for (let i = 0; i < n; i++) {
    best[i] = pieces[i].end - pieces[i].start;
    for (let k = 0; k < i; k++) {
      if (pieces[k].posB < pieces[i].posB && best[k] + (pieces[i].end - pieces[i].start) > best[i]) { best[i] = best[k] + (pieces[i].end - pieces[i].start); prev[i] = k; }
    }
    if (top < 0 || best[i] > best[top]) top = i;
  }
  const keep = new Set<number>();
  for (let i = top; i >= 0; i = prev[i]) keep.add(i);
  return keep;
}

/** Stretches of the take both edits play but in another order, neighbours joined. */
export function movedStretches(a: EditDoc, b: EditDoc): Stretch[] {
  const pieces = commonPieces(a, b);
  const keep = inOrder(pieces);
  const moved = pieces.filter((_, i) => !keep.has(i)).sort((p, q) => p.start - q.start);
  const out: Stretch[] = [];
  for (const p of moved) {
    const last = out[out.length - 1];
    if (last && p.start <= last.end + EPS) last.end = Math.max(last.end, p.end);
    else out.push({ start: p.start, end: p.end });
  }
  return out.filter((s) => s.end - s.start >= MIN_CLIP_SEC).map((s) => ({ start: round3(s.start), end: round3(s.end) }));
}

/** Everything that changed in what plays, from `before` to `after`. */
export function compareRanges(before: EditDoc, after: EditDoc): RangeDiff {
  const ka = keptStretches(before);
  const kb = keptStretches(after);
  const change = (kind: RangeChange['kind'], s: Stretch): RangeChange => {
    const pa = kind === 'added' ? [] : playedAt(before, s);
    const pb = kind === 'removed' ? [] : playedAt(after, s);
    return { kind, start: s.start, end: s.end, before: pa, after: pb, length: lengthOf(kind === 'removed' ? pa : pb) };
  };
  return {
    removed: subtract(ka, kb).map((s) => change('removed', s)),
    added: subtract(kb, ka).map((s) => change('added', s)),
    moved: movedStretches(before, after).map((s) => change('moved', s)),
    lengthBefore: totalLength(before), lengthAfter: totalLength(after),
  };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "12 cuts, 3 restored, 1 moved, 1 min 40 s shorter"; "No changes to the cut" when nothing plays differently. */
export function rangeSummary(d: RangeDiff): string {
  const parts: string[] = [];
  if (d.removed.length) parts.push(plural(d.removed.length, 'cut'));
  if (d.added.length) parts.push(`${d.added.length} restored`);
  if (d.moved.length) parts.push(`${d.moved.length} moved`);
  const delta = round3(d.lengthAfter - d.lengthBefore);
  if (Math.abs(delta) >= 0.05) parts.push(`${spoken(Math.abs(delta))} ${delta > 0 ? 'longer' : 'shorter'}`);
  else if (parts.length) parts.push('same length');
  return parts.length ? parts.join(', ') : 'No changes to the cut';
}

/**
 * Where to put the playhead of `doc` for a moment of source time: where it plays, or else where the cut
 * that took it sits (the end of the last kept part before it), or the start.
 */
export function jumpTarget(doc: EditDoc, source: number): number {
  const at = sourceToEdited(doc, source);
  if (at !== null) return at;
  let best: { end: number; to: number } | null = null;
  for (const sp of spans(doc)) {
    if (!ownsTake(sp.clip) || sp.clip.end > source + EPS) continue;
    if (!best || sp.clip.end > best.end) best = { end: sp.clip.end, to: sp.to };
  }
  return round3(best?.to ?? 0);
}

/** True when some of the stretch is cut from `doc` now (so "Restore this part" has something to bring back). */
export function cutNow(doc: EditDoc, s: Stretch, duration: number): boolean {
  return cutsOf(doc, Math.max(duration, s.end)).some((c) => Math.min(c.end, s.end) - Math.max(c.start, s.start) > EPS);
}

/** Brings a removed stretch back into `doc` (it rejoins the clips it was cut from, lib/edit/text.ts restoreRange). Null when none of it is cut. */
export function restorePart(doc: EditDoc, s: Stretch, duration: number): EditDoc | null {
  return restoreRange(doc, s.start, s.end, { duration: Math.max(duration, s.end) });
}
