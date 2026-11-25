/**
 * Editing by transcript: deleting words removes their time from the edit's
 * clips, and removed words can be brought back. Pure rules on top of
 * lib/edit/doc.ts (which is not changed by this file).
 *
 * The transcript is always read in SOURCE order (the order things were said
 * in the take), whatever order the clips play in: a clip moved or trimmed on
 * the timeline changes which words are kept, never where they are shown.
 * Removed words stay in place, struck through.
 *
 * Where a cut edge goes (the rule users ask for: never clip a word):
 * - It sits in the silence between the removed word and the nearest word that
 *   is still kept, at the middle of that gap.
 * - At least `minKeepSec` (30 to 80 ms, 50 by default) of the gap stays on
 *   the kept word's side. When the gap is shorter than that, all of it stays
 *   with the kept word and the cut starts exactly at the removed word.
 * - Never inside a kept word: when two people talk over each other, the cut
 *   stops at the kept word and the removed word is cut short instead.
 * Speech-to-text often reports words back to back (no gap at all); the edge
 * is then the word boundary itself. A caller that has the waveform can pass
 * `quietest` to move such an edge to the quietest moment close by.
 *
 * Checked by lib/edit/__checks__/text.check.mjs.
 */

import { MIN_CLIP_SEC, newClipId, ownsTake, rangesOf, round3, spans, SOURCE_STRIDE, withPieceAudio, joinClips, type EditClip, type EditDoc } from './doc';
import { isReversed, offsetAt, speedOf } from './clipTime';

export interface TextWord { start: number; end: number; text: string; confidence?: number; speaker?: string; /** The stored speaker label when `speaker` is the name shown (lib/edit/speakers.ts). */ speakerId?: string }

export interface TextOptions {
  /** Silence left beside a kept word, seconds. Held to 0.03..0.08. */
  minKeepSec?: number;
  /** Length of the take. Without it the last word's cut stops at the word. */
  duration?: number;
  /**
   * Optional: the quietest moment between two source times (from a waveform).
   * Used only where words touch with no gap, and only within `SNAP_SEC` of
   * the boundary, to place the edge where the sound really dips.
   */
  quietest?: (from: number, to: number) => number | null;
}

export const DEFAULT_KEEP_SEC = 0.05;
export const KEEP_MIN_SEC = 0.03;
export const KEEP_MAX_SEC = 0.08;
/** How far `quietest` may move an edge away from a boundary between touching words. */
export const SNAP_SEC = 0.06;
const EPS = 0.0005;
/** How many earlier (or later) words are looked at for one that talks over the selection. */
const OVERLAP_LOOK = 8;

export const KEPT = 0;
export const REMOVED = 1;
/** Some of the word's time is cut and some is kept (a timeline trim through it). */
export const PARTIAL = 2;
export type WordState = typeof KEPT | typeof REMOVED | typeof PARTIAL;

export interface WordMap {
  /** One WordState per word. */
  state: Uint8Array;
  /** Where each word starts in EDITED time; NaN when it is removed. */
  edited: Float64Array;
}

export const keepOf = (opts?: TextOptions) => Math.min(KEEP_MAX_SEC, Math.max(KEEP_MIN_SEC, opts?.minKeepSec ?? DEFAULT_KEEP_SEC));

interface Placed { start: number; end: number; from: number; clip: EditClip }

/** The clips in take order, each with the edited time it starts at. Freeze frames show no stretch of the take and are left out. */
function placed(doc: EditDoc): Placed[] {
  return spans(doc).filter((s) => ownsTake(s.clip)).map((s) => ({ start: s.clip.start, end: s.clip.end, from: s.from, clip: s.clip })).sort((a, b) => a.start - b.start);
}

/** Index of the last clip starting at or before `t`, or -1. */
function clipBefore(clips: Placed[], t: number): number {
  let lo = 0;
  let hi = clips.length - 1;
  let hit = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (clips[mid].start <= t + EPS) { hit = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return hit;
}

/** For every word: kept, removed or partly removed, and where it plays in the edit. Fast enough for a two-hour take on every change. */
export function mapWords(words: ReadonlyArray<TextWord>, doc: EditDoc): WordMap {
  const clips = placed(doc);
  const state = new Uint8Array(words.length);
  const edited = new Float64Array(words.length).fill(Number.NaN);
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const length = Math.max(0, w.end - w.start);
    let covered = 0;
    let at = Number.NaN;
    let justBefore = w.start <= EPS;
    let justAfter = false;
    for (let c = Math.max(0, clipBefore(clips, w.start) - 1); c < clips.length && clips[c].start < w.end + EPS; c++) {
      const clip = clips[c];
      if (clip.start < w.start - EPS && clip.end >= w.start - EPS) justBefore = true;
      const holds = clip.start <= w.start + EPS && clip.end > w.start + EPS;
      if (holds) justAfter = true;
      const lo = Math.max(w.start, clip.start);
      const hi = Math.min(w.end, clip.end);
      if (hi - lo > EPS || (length <= EPS && holds)) {
        covered += Math.max(0, hi - lo);
        if (Number.isNaN(at)) at = round3(clip.from + Math.min(offsetAt(clip.clip, lo) ?? 0, offsetAt(clip.clip, hi) ?? 0));
      }
    }
    // A word with no length (transcripts have a few) has no sound of its own: it is kept
    // while the moment it sits at plays through, and goes with a cut that starts or ends there.
    if (length <= EPS) state[i] = justBefore && justAfter ? KEPT : REMOVED;
    else state[i] = covered >= length - 2 * EPS ? KEPT : covered <= EPS ? REMOVED : PARTIAL;
    if (state[i] !== REMOVED) edited[i] = at;
  }
  return { state, edited };
}

/** A time held between two limits after rounding to milliseconds, so rounding can never push an edge into a word. */
function fit(t: number, lo: number, hi: number): number {
  let r = round3(t);
  if (r < lo) r = Math.ceil(lo * 1000 - 1e-6) / 1000;
  if (r > hi) r = Math.floor(hi * 1000 + 1e-6) / 1000;
  return r;
}

/** Start of a cut: a kept word ends at `keptEnd`, the first removed word starts at `removedStart`. */
export function cutStartEdge(keptEnd: number, removedStart: number, opts?: TextOptions): number {
  if (keptEnd >= removedStart - EPS) return snapped(Math.max(keptEnd, removedStart), opts);
  return fit(Math.min(removedStart, Math.max((keptEnd + removedStart) / 2, keptEnd + keepOf(opts))), keptEnd, removedStart);
}

/** End of a cut: the last removed word ends at `removedEnd`, a kept word starts at `keptStart`. */
export function cutEndEdge(removedEnd: number, keptStart: number, opts?: TextOptions): number {
  if (keptStart <= removedEnd + EPS) return snapped(Math.min(keptStart, removedEnd), opts);
  return fit(Math.max(removedEnd, Math.min((removedEnd + keptStart) / 2, keptStart - keepOf(opts))), removedEnd, keptStart);
}

/** Words that touch: the boundary itself, or the quietest moment within SNAP_SEC of it when the caller has a waveform. */
function snapped(boundary: number, opts?: TextOptions): number {
  const quiet = opts?.quietest?.(boundary - SNAP_SEC, boundary + SNAP_SEC);
  const t = typeof quiet === 'number' && Number.isFinite(quiet) && Math.abs(quiet - boundary) <= SNAP_SEC + EPS ? quiet : boundary;
  return round3(Math.max(0, t));
}

/** Where on the source axis the source holding `t` starts (0 for the edit's own take). Words of two sources never act as each other's neighbours. */
const slotStart = (t: number) => Math.floor((t + EPS) / SOURCE_STRIDE) * SOURCE_STRIDE;
/** With no kept word after it in an added source, a cut ends this far past the last removed word (the take's own end is known; an added source's is not here). */
const SOURCE_TAIL_SEC = 0.5;

/** Where the nearest word with kept sound before `i` ends (the latest end among it and the few before it, for people talking over each other); null when there is none. */
function wallBefore(words: ReadonlyArray<TextWord>, state: Uint8Array, i: number): number | null {
  let j = i - 1;
  while (j >= 0 && state[j] === REMOVED) j--;
  if (j < 0 || slotStart(words[j].start) !== slotStart(words[i].start)) return null;
  let wall = words[j].end;
  for (let k = j - 1; k >= 0 && k >= j - OVERLAP_LOOK; k--) if (state[k] !== REMOVED && words[k].end > wall) wall = words[k].end;
  return wall;
}

/** Where the nearest word with kept sound after `i` starts; null when there is none. */
function wallAfter(words: ReadonlyArray<TextWord>, state: Uint8Array, i: number): number | null {
  let j = i + 1;
  while (j < words.length && state[j] === REMOVED) j++;
  return j < words.length && slotStart(words[j].start) === slotStart(words[i].start) ? words[j].start : null;
}

function extent(words: ReadonlyArray<TextWord>, a: number, b: number): { start: number; end: number } {
  let start = words[a].start;
  let end = words[a].end;
  for (let i = a + 1; i <= b; i++) { start = Math.min(start, words[i].start); end = Math.max(end, words[i].end); }
  return { start, end };
}

const ordered = (words: ReadonlyArray<TextWord>, from: number, to: number): [number, number] =>
  [Math.max(0, Math.min(from, to)), Math.min(words.length - 1, Math.max(from, to))];

/**
 * The source time that deleting words `from..to` (inclusive, either order)
 * removes. Words already removed at either end are skipped; null when all of
 * them are, or when someone else talks over the whole selection.
 */
export function wordsCut(words: ReadonlyArray<TextWord>, map: WordMap, from: number, to: number, opts?: TextOptions): { start: number; end: number; from: number; to: number } | null {
  let [a, b] = ordered(words, from, to);
  while (a <= b && map.state[a] === REMOVED) a++;
  while (b >= a && map.state[b] === REMOVED) b--;
  if (a > b) return null;
  const raw = extent(words, a, b);
  const slot = slotStart(raw.start);
  const left = wallBefore(words, map.state, a) ?? slot;
  const after = wallAfter(words, map.state, b);
  const right = after ?? (slot > 0 ? raw.end + SOURCE_TAIL_SEC : Math.max(raw.end, opts?.duration ?? 0));
  const start = left > raw.start ? round3(left) : cutStartEdge(left, raw.start, opts);
  const end = right < raw.end ? round3(right) : cutEndEdge(raw.end, right, opts);
  return end - start > EPS ? { start, end, from: a, to: b } : null;
}

const keepable = (c: EditClip) => round3(c.end - c.start) >= MIN_CLIP_SEC;

/**
 * Removes a stretch of SOURCE time from every clip that shows it, whatever
 * order the clips play in. Pieces too short to keep go with it. Null when
 * nothing changes or nothing would be left.
 */
export function cutSource(doc: EditDoc, start: number, end: number): EditDoc | null {
  if (end - start <= EPS) return null;
  const out: EditClip[] = [];
  let changed = false;
  for (const c of doc.clips) {
    // A repeat (a copy played again) is its own instance: words deleted in the transcript leave it as it is.
    if (!ownsTake(c) || c.end <= start + EPS || c.start >= end - EPS) { out.push(c); continue; }
    changed = true;
    // The pieces keep the clip's speed and direction; a reversed clip plays its later piece first, so there the
    // later piece keeps the fade in and the earlier one the fade out.
    const rev = isReversed(c);
    const hasHead = start > c.start + EPS && keepable({ ...c, end: round3(start) });
    const head: EditClip = withPieceAudio({ ...c, end: round3(start) }, c.audio, !rev, rev);
    const tail: EditClip = withPieceAudio({ ...c, id: hasHead ? newClipId() : c.id, start: round3(end) }, c.audio, rev || !hasHead, !rev || !hasHead);
    const keepTail = end < c.end - EPS && keepable(tail);
    const pieces = [...(hasHead ? [head] : []), ...(keepTail ? [tail] : [])];
    if (rev) pieces.reverse();
    out.push(...pieces);
  }
  return changed && out.length > 0 ? { ...doc, clips: out } : null;
}

/** Deleting words `from..to` (inclusive): their time leaves the edit, joined with any cut it touches. Null when there is nothing to remove. */
export function deleteWords(doc: EditDoc, words: ReadonlyArray<TextWord>, from: number, to: number, opts?: TextOptions): EditDoc | null {
  if (words.length === 0) return null;
  const cut = wordsCut(words, mapWords(words, doc), from, to, opts);
  return cut ? cutSource(doc, cut.start, cut.end) : null;
}

/**
 * Puts one removed stretch back. Where it plays:
 * 1. Between the clip it was cut from, when the two halves still sit next to
 *    each other in the play order: they become one clip again (the exact
 *    reverse of the cut, same clip id).
 * 2. Otherwise at the end of the clip that plays the moment just before it,
 *    so it follows what it followed in the take, wherever that clip was moved.
 * 3. Otherwise at the front of the clip that plays the moment just after it.
 * 4. With no clip touching it, as its own clip right after the clip holding
 *    the nearest earlier part of the take (or before the nearest later one).
 */
function restorePiece(doc: EditDoc, start: number, end: number): EditDoc {
  const clips = [...doc.clips];
  const i = clips.findIndex((c) => ownsTake(c) && Math.abs(c.end - start) <= EPS);
  const j = clips.findIndex((c) => ownsTake(c) && Math.abs(c.start - end) <= EPS);
  if (i >= 0 && j === i + 1 && speedOf(clips[i]) === speedOf(clips[j]) && !isReversed(clips[i]) && !isReversed(clips[j])) clips.splice(i, 2, joinClips(clips[i], clips[j]));
  else if (i >= 0) clips[i] = { ...clips[i], end: round3(end) };
  else if (j >= 0) clips[j] = { ...clips[j], start: round3(start) };
  else {
    if (end - start < MIN_CLIP_SEC) return doc;
    let before = -1;
    let after = -1;
    clips.forEach((c, k) => {
      if (!ownsTake(c)) return;
      if (c.end <= start + EPS && (before < 0 || c.end > clips[before].end)) before = k;
      if (c.start >= end - EPS && (after < 0 || c.start < clips[after].start)) after = k;
    });
    clips.splice(before >= 0 ? before + 1 : Math.max(0, after), 0, { id: newClipId(), start: round3(start), end: round3(end) });
  }
  return { ...doc, clips };
}

/**
 * Every stretch of the take no clip shows, in take order, however short (a
 * very short word leaves a cut shorter than the shortest clip; it must still
 * be restorable, so doc.ts `removedSections`, which skips those, is not used).
 */
export function cutsOf(doc: EditDoc, duration: number): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = [];
  // Each source on its own (added sources sit apart on the source axis; the space between them is no take at all).
  for (const r of rangesOf(doc, duration)) {
    const sorted = doc.clips.filter((c) => ownsTake(c) && c.start >= r.at - EPS && c.start < r.end).sort((a, b) => a.start - b.start);
    if (r.id !== null && sorted.length === 0) continue;
    let at = r.at;
    for (const c of sorted) {
      if (c.start - at > EPS) out.push({ start: round3(at), end: round3(c.start) });
      at = Math.max(at, c.end);
    }
    if (r.end - at > EPS) out.push({ start: round3(at), end: round3(r.end) });
  }
  return out;
}

/** The most clips one edit may hold (backend utils/editSchema.ts MAX_CLIPS). */
export const MAX_EDIT_CLIPS = 2000;

/** The end of the edit's own take as far as it is known (added sources carry their own length). */
const takeEnd = (doc: EditDoc, atLeast: number, opts?: TextOptions) =>
  Math.max(opts?.duration ?? 0, atLeast < SOURCE_STRIDE ? atLeast : 0, doc.clips.reduce((m, c) => (c.start < SOURCE_STRIDE ? Math.max(m, c.end) : m), 0));

/** Brings back whatever is removed between two source times (see `restorePiece` for where it plays). Null when nothing there is removed. */
export function restoreRange(doc: EditDoc, start: number, end: number, opts?: TextOptions): EditDoc | null {
  let next = doc;
  for (const gap of cutsOf(doc, takeEnd(doc, end, opts))) {
    const lo = Math.max(gap.start, start);
    const hi = Math.min(gap.end, end);
    if (hi - lo > EPS) next = restorePiece(next, round3(lo), round3(hi));
  }
  return next === doc ? null : next;
}

/** True when the nearest word with any length before (-1) or after (1) word `i` is removed: the cut goes on over it. Words with no length have no sound to leave cut. */
function removedSound(words: ReadonlyArray<TextWord>, state: Uint8Array, i: number, dir: -1 | 1): boolean {
  let k = i + dir;
  while (k >= 0 && k < words.length && words[k].end - words[k].start <= EPS) k += dir;
  return k >= 0 && k < words.length && state[k] === REMOVED;
}

/**
 * Brings words `from..to` back. The time that returns is what deleting just
 * these words would remove, so a delete followed by a restore of the same
 * words gives back the same clips, and restoring some words of a longer cut
 * leaves the rest of it cut with the usual margin beside the restored words.
 */
export function restoreWords(doc: EditDoc, words: ReadonlyArray<TextWord>, from: number, to: number, opts?: TextOptions): EditDoc | null {
  if (words.length === 0) return null;
  const { state } = mapWords(words, doc);
  let [a, b] = ordered(words, from, to);
  while (a <= b && state[a] === KEPT) a++;
  while (b >= a && state[b] === KEPT) b--;
  if (a > b) return null;
  const raw = extent(words, a, b);
  let start: number;
  if (a > 0 && state[a - 1] === REMOVED) start = cutEndEdge(Math.min(words[a - 1].end, raw.start), raw.start, opts);
  else {
    const left = wallBefore(words, state, a) ?? slotStart(raw.start);
    start = left > raw.start ? left : cutStartEdge(left, raw.start, opts);
  }
  let end: number;
  if (b < words.length - 1 && state[b + 1] === REMOVED) end = cutStartEdge(raw.end, Math.max(words[b + 1].start, raw.end), opts);
  else {
    const right = wallAfter(words, state, b) ?? (slotStart(raw.start) > 0 ? raw.end + SOURCE_TAIL_SEC : takeEnd(doc, raw.end, opts));
    end = right < raw.end ? right : cutEndEdge(raw.end, right, opts);
  }
  // An edge within reach of the cut's own edge takes it, so a cut placed with a waveform (or before
  // one was loaded) still comes back whole instead of leaving a sliver of it behind.
  const reach = SNAP_SEC + 0.005;
  for (const cut of cutsOf(doc, takeEnd(doc, end, opts))) {
    if (cut.end <= start - reach || cut.start >= end + reach) continue;
    if (Math.abs(cut.start - start) <= reach && !removedSound(words, state, a, -1)) start = cut.start;
    if (Math.abs(cut.end - end) <= reach && !removedSound(words, state, b, 1)) end = cut.end;
  }
  return restoreRange(doc, start, end, opts);
}

/** Brings back one whole cut: `cutIndex` counts `cutsOf(doc, duration)`, in take order. */
export function restoreCut(doc: EditDoc, cutIndex: number, duration: number): EditDoc | null {
  const gap = cutsOf(doc, duration)[cutIndex];
  return gap ? restoreRange(doc, gap.start, gap.end, { duration }) : null;
}

/** How many of words `from..to` are in each state. */
export function countStates(map: WordMap, from: number, to: number): { kept: number; removed: number; partial: number } {
  const out = { kept: 0, removed: 0, partial: 0 };
  for (let i = Math.max(0, Math.min(from, to)); i <= Math.min(map.state.length - 1, Math.max(from, to)); i++) {
    if (map.state[i] === KEPT) out.kept++; else if (map.state[i] === REMOVED) out.removed++; else out.partial++;
  }
  return out;
}

/** The run of removed words around word `i` (the whole struck-through stretch), or null when `i` is kept. */
export function removedRun(map: WordMap, i: number): { from: number; to: number } | null {
  if (i < 0 || i >= map.state.length || map.state[i] === KEPT) return null;
  let from = i;
  let to = i;
  while (from > 0 && map.state[from - 1] !== KEPT) from--;
  while (to < map.state.length - 1 && map.state[to + 1] !== KEPT) to++;
  return { from, to };
}
