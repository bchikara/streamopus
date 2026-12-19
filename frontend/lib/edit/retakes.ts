/**
 * Find retakes and Tighten turned into ordinary cuts. The server finds them
 * (GET /api/edits/:id/retakes, backend utils/retakeFind.ts and
 * utils/tightenFind.ts) in each source's own seconds and word numbers; these
 * pure rules place them on the source axis, decide what accepting one takes
 * out, and tell whether it already is. Checked by
 * lib/edit/__checks__/retakes.check.mjs.
 *
 * Accepting a retake removes every attempt but the kept one, and whatever
 * was said between them ("let me start again"), with the same edge rules as
 * deleting words by hand (lib/edit/text.ts deleteWords), so cuts made before,
 * clips played in another order and clips at another speed are all respected,
 * and it is one undo step. Tightening a stretch cuts only inside pauses (or,
 * for crosstalk, the middle at word edges): source-time cuts like Clean up's
 * silences. Nothing is ever removed without the person asking.
 */

import { ownsTake, round3, spoken, totalLength, type EditDoc, type EditSourceRef } from './doc';
import { cutSource, deleteWords, mapWords, MAX_EDIT_CLIPS, REMOVED, restoreRange, restoreWords, type TextOptions, type TextWord, type WordMap } from './text';

export interface RetakeAttempt { from: number; to: number; start: number; end: number; complete: boolean }
export type RetakeReason = 'restart' | 'cue' | 'mark' | 'repeat';
export interface RetakeGroup {
  id: string; speaker?: string; attempts: RetakeAttempt[]; keeper: number;
  reason: RetakeReason; confidence: 'high' | 'medium'; similarity: number; cue?: string;
}
export type DullKind = 'slow' | 'crosstalk';
export interface DullStretch {
  id: string; kind: DullKind; start: number; end: number; wordFrom: number; wordTo: number;
  wpm: number; pauseSec: number; speakers: string[]; cuts: Array<{ start: number; end: number }>; saves: number;
}
export type LevelsState = 'ready' | 'preparing' | 'none';
/** One source's answer, in its own seconds and word numbers. */
export interface SourceRetakes { retakes: RetakeGroup[]; dull: DullStretch[]; levels?: LevelsState; version?: string; hasWords?: boolean }
export interface PlacedRetakes { retakes: RetakeGroup[]; dull: DullStretch[]; levels: LevelsState; version: string; hasWords: boolean }

const EPS = 0.0005;
/** A placed word must start where the server said, within this, or the transcript changed since: left out. */
const WORD_MATCH_SEC = 0.011;

interface Slot { id: string; at: number }
interface Part { id: string; from: number; count: number }

function moveGroup(g: RetakeGroup, slot: Slot, k: number, part: Part, words: ReadonlyArray<TextWord>): RetakeGroup | null {
  const attempts = g.attempts.map((a) => ({ ...a, from: a.from + part.from, to: a.to + part.from, start: round3(a.start + slot.at), end: round3(a.end + slot.at) }));
  for (const a of attempts) {
    const w = words[a.from];
    if (a.to - part.from >= part.count || !w || Math.abs(w.start - a.start) > WORD_MATCH_SEC) return null;
  }
  return { ...g, id: `${k}:${g.id}`, attempts };
}

function moveDull(d: DullStretch, slot: Slot, k: number, part: Part | undefined): DullStretch | null {
  if (!part || d.wordTo >= part.count) return null;
  return {
    ...d, id: `${k}:${d.id}`, start: round3(d.start + slot.at), end: round3(d.end + slot.at), wordFrom: d.wordFrom + part.from, wordTo: d.wordTo + part.from,
    cuts: d.cuts.map((c) => ({ start: round3(c.start + slot.at), end: round3(c.end + slot.at) })),
  };
}

const levelRank: Record<LevelsState, number> = { none: 0, ready: 1, preparing: 2 };

/**
 * The take's and every added source's suggestions on the source axis and in
 * the combined word list (lib/edit/smartTools.ts placeFound does the same for
 * Clean up). An added source no longer in the edit, or whose words moved, is
 * left out.
 */
export function placeRetakes(main: SourceRetakes, added: ReadonlyArray<SourceRetakes & { id: string }>, opts: {
  mainId: string; refs: ReadonlyArray<EditSourceRef>; parts: ReadonlyArray<Part>; words: ReadonlyArray<TextWord>;
}): PlacedRetakes {
  const out: PlacedRetakes = { retakes: [], dull: [], levels: 'none', version: '', hasWords: false };
  const all: Array<{ found: SourceRetakes; slot: Slot }> = [{ found: main, slot: { id: opts.mainId, at: 0 } }];
  for (const a of added) {
    const ref = opts.refs.find((r) => r.id === a.id);
    if (ref) all.push({ found: a, slot: { id: a.id, at: ref.at } });
  }
  const versions: string[] = [];
  all.forEach(({ found, slot }, k) => {
    const part = opts.parts.find((p) => p.id === slot.id) ?? (k === 0 && opts.parts.length === 0 ? { id: slot.id, from: 0, count: opts.words.length } : undefined);
    if (part) for (const g of found.retakes) { const m = moveGroup(g, slot, k, part, opts.words); if (m) out.retakes.push(m); }
    for (const d of found.dull) { const m = moveDull(d, slot, k, part); if (m) out.dull.push(m); }
    const state = found.levels ?? 'none';
    if (levelRank[state] > levelRank[out.levels]) out.levels = state;
    out.hasWords ||= found.hasWords !== false && (found.retakes.length > 0 || found.hasWords === true);
    versions.push(found.version ?? '');
  });
  out.version = versions.join('.');
  out.retakes.sort((a, b) => a.attempts[0].start - b.attempts[0].start);
  out.dull.sort((a, b) => a.start - b.start);
  return out;
}

/** Word ranges accepting `g` with attempt `keeper` kept removes: everything before it back to the first attempt, and after it to the end of the last. */
export function retakeRanges(g: RetakeGroup, keeper: number): Array<[number, number]> {
  const k = Math.min(Math.max(0, keeper), g.attempts.length - 1);
  const first = g.attempts[0];
  const last = g.attempts[g.attempts.length - 1];
  const kept = g.attempts[k];
  const out: Array<[number, number]> = [];
  if (k > 0) out.push([first.from, kept.from - 1]);
  if (k < g.attempts.length - 1) out.push([kept.to + 1, last.to]);
  return out.filter(([a, b]) => b >= a);
}

const allRemoved = (map: WordMap, from: number, to: number) => {
  for (let i = from; i <= to; i++) if (map.state[i] !== REMOVED) return false;
  return true;
};

export type RetakeState = 'pending' | 'applied' | 'blocked';

/**
 * 'applied' when every word the keeper choice removes is already out;
 * 'blocked' when the attempt to keep is itself cut (accepting would leave no
 * version at all: restore it or keep another one first); else 'pending'.
 */
export function retakeState(map: WordMap, g: RetakeGroup, keeper: number): RetakeState {
  const kept = g.attempts[Math.min(Math.max(0, keeper), g.attempts.length - 1)];
  const ranges = retakeRanges(g, keeper);
  if (ranges.every(([a, b]) => allRemoved(map, a, b))) return 'applied';
  return allRemoved(map, kept.from, kept.to) ? 'blocked' : 'pending';
}

/** Removes the other attempts (one change). Null when nothing changes, the keeper is cut, or the edit would hold too many cuts. */
export function acceptRetake(doc: EditDoc, words: ReadonlyArray<TextWord>, map: WordMap, g: RetakeGroup, keeper: number, opts?: TextOptions): EditDoc | null {
  if (retakeState(map, g, keeper) !== 'pending') return null;
  let next = doc;
  for (const [a, b] of retakeRanges(g, keeper)) next = deleteWords(next, words, a, b, opts) ?? next;
  return next === doc || next.clips.length > MAX_EDIT_CLIPS ? null : next;
}

/** Brings back what accepting removed, leaving cuts around it alone. */
export function restoreRetake(doc: EditDoc, words: ReadonlyArray<TextWord>, g: RetakeGroup, keeper: number, opts?: TextOptions): EditDoc | null {
  let next = doc;
  for (const [a, b] of retakeRanges(g, keeper)) next = restoreWords(next, words, a, b, opts) ?? next;
  return next === doc ? null : next;
}

export interface Chosen { group: RetakeGroup; keeper: number }

/** Accepts every pending choice in order as one change: how many places and seconds, and how many were left (keeper cut, edit full). */
export function acceptAll(doc: EditDoc, words: ReadonlyArray<TextWord>, chosen: ReadonlyArray<Chosen>, opts?: TextOptions): { doc: EditDoc; places: number; seconds: number; skipped: number } | null {
  let next = doc;
  let current = mapWords(words, doc);
  let places = 0;
  let skipped = 0;
  for (const c of chosen) {
    const made = acceptRetake(next, words, current, c.group, c.keeper, opts);
    if (!made) { if (retakeState(current, c.group, c.keeper) === 'blocked' || next.clips.length >= MAX_EDIT_CLIPS) skipped++; continue; }
    next = made;
    current = mapWords(words, next);
    places++;
  }
  return places === 0 ? null : { doc: next, places, seconds: round3(totalLength(doc) - totalLength(next)), skipped };
}

/** True when nothing a stretch's tightening removes still plays. */
export function dullApplied(doc: EditDoc, d: DullStretch): boolean {
  return d.cuts.every((cut) => !doc.clips.some((c) => ownsTake(c) && c.end > cut.start + EPS && c.start < cut.end - EPS));
}

/** Tightens a stretch: each of its cuts, where something of it still plays. Null when nothing changes. */
export function tightenDull(doc: EditDoc, d: DullStretch): EditDoc | null {
  let next = doc;
  for (const c of d.cuts) next = cutSource(next, c.start, c.end) ?? next;
  return next === doc || next.clips.length > MAX_EDIT_CLIPS ? null : next;
}

export function restoreDull(doc: EditDoc, d: DullStretch, opts?: TextOptions): EditDoc | null {
  let next = doc;
  for (const c of d.cuts) next = restoreRange(next, c.start, c.end, opts) ?? next;
  return next === doc ? null : next;
}

/** What tightening a stretch would save now (parts already cut do not count). */
export function dullSaves(doc: EditDoc, d: DullStretch): number {
  const made = tightenDull(doc, d);
  return made ? round3(totalLength(doc) - totalLength(made)) : 0;
}

export const RETAKE_EARLIER = 1;
export const RETAKE_KEPT = 2;

/** Per word: RETAKE_EARLIER for words accepting would remove, RETAKE_KEPT for the attempt kept, 0 otherwise. Only pending groups are marked. */
export function retakeMarks(count: number, map: WordMap, chosen: ReadonlyArray<Chosen>): Uint8Array | null {
  if (chosen.length === 0) return null;
  const out = new Uint8Array(count);
  for (const { group, keeper } of chosen) {
    if (retakeState(map, group, keeper) !== 'pending') continue;
    for (const [a, b] of retakeRanges(group, keeper)) for (let i = a; i <= b && i < count; i++) out[i] = RETAKE_EARLIER;
    const kept = group.attempts[keeper];
    for (let i = kept.from; i <= kept.to && i < count; i++) out[i] = RETAKE_KEPT;
  }
  return out;
}

/** "Says it again after 'let me start again'", for the reason chip. */
export function reasonLabel(g: RetakeGroup): string {
  if (g.reason === 'cue') return g.cue ? `After “${g.cue}”` : 'After a cue';
  if (g.reason === 'mark') return 'Marked in the studio';
  if (g.reason === 'repeat') return 'Said twice';
  return 'Started again';
}

/** "Slow, 88 words a minute, 6 s of pauses" / "Talking over each other, quietly". */
export function dullLabel(d: DullStretch): string {
  if (d.kind === 'crosstalk') return `Talking over each other for ${spoken(d.end - d.start)}, quietly`;
  return `Slow: ${d.wpm} words a minute, ${spoken(d.pauseSec)} of pauses`;
}
