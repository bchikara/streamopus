/**
 * Rearranging the edit by its text, and keeping a text selection and the
 * timeline in step. Pure rules on top of lib/edit/doc.ts and text.ts.
 *
 * Moving words (Descript and Riverside: cut and paste script text, or drag it,
 * and the media moves with it):
 * - What moves is what deleting those words would cut (text.ts wordsCut:
 *   edges in the silence beside the words, never inside a word), so a move
 *   never clips a word; words with nothing kept before (or after) them in
 *   their source take the whole lead-in (or tail) along, so moving the last
 *   sentence leaves no stray silence at the end and moving it back makes the
 *   clip whole again.
 * - The clips are split at those edges; the pieces keep their speed,
 *   direction and sound settings, and play in the order they did.
 * - They go in at the silence before the target word: the clip there is split
 *   in the middle of the gap between that word and the one before it.
 * - Nothing else changes: the edit is as long as before (what follows closes
 *   up behind the moved words and makes room where they land), and anything
 *   anchored to SOURCE time (layers, layouts, captions, kept sounds) goes with
 *   its words, as on any reorder. Freeze frames stay where they are.
 * - Every word plays once: a move is never a copy (each moment of a take plays
 *   once in an edit, so the transcript can always say what is kept).
 * Added sources sit on the same source axis (doc.ts SOURCE_STRIDE), so words
 * move between source blocks the same way.
 *
 * The transcript keeps showing words in the order they were said; where the
 * play order leaves that order, `playJumps` says so.
 * Checked by lib/edit/__checks__/text-edit.check.mjs.
 */

import { MIN_CLIP_SEC, joinClips, newClipId, ownsTake, rangeAt, round3, spans, SOURCE_STRIDE, withPieceAudio, type EditClip, type EditDoc } from './doc';
import { isFreeze, isReversed, offsetAt, speedOf } from './clipTime';
import { sourceRanges } from './captionFixes';
import { cutSource, mapWords, MAX_EDIT_CLIPS, REMOVED, wordsCut, type TextOptions, type TextWord, type WordMap } from './text';
import { expandToSentence, type WordRange } from './textSearch';

const EPS = 0.0005;
const slotOf = (t: number) => Math.floor((t + EPS) / SOURCE_STRIDE);

/** The parts of every clip that show source `start..end`, in play order, each with the sound settings it keeps. Freeze frames are left out. */
export function piecesOf(doc: EditDoc, start: number, end: number): EditClip[] {
  const out: EditClip[] = [];
  for (const c of doc.clips) {
    if (!ownsTake(c)) continue;
    const lo = Math.max(c.start, start);
    const hi = Math.min(c.end, end);
    if (hi - lo <= EPS) continue;
    const hasStart = lo <= c.start + EPS;
    const hasEnd = hi >= c.end - EPS;
    if (hasStart && hasEnd) { out.push(c); continue; }
    if (round3(hi - lo) < MIN_CLIP_SEC) continue;
    const rev = isReversed(c);
    out.push(withPieceAudio({ ...c, id: newClipId(), start: round3(lo), end: round3(hi) }, c.audio, rev ? hasEnd : hasStart, rev ? hasStart : hasEnd));
  }
  return out;
}

const joinable = (a: EditClip | undefined, b: EditClip | undefined) => !!a && !!b && !isFreeze(a) && !isFreeze(b) && !isReversed(a) && !isReversed(b) && !a.repeat === !b.repeat
  && speedOf(a) === speedOf(b) && Math.abs(a.end - b.start) <= EPS;

/**
 * Where something placed at source moment `p` goes in the play order: inside a
 * clip, the clip is split there (too close to one of its ends, it goes at that
 * end); in a cut, before the next clip of the same source in take order (or
 * after the one before it). Null when that source has no clip at all.
 */
export function placeAt(doc: EditDoc, p: number): { doc: EditDoc; at: number } | null {
  const clips = doc.clips;
  const k = clips.findIndex((c) => ownsTake(c) && c.start < p - EPS && c.end > p + EPS);
  if (k >= 0) {
    const c = clips[k];
    const rev = isReversed(c);
    if (round3(p - c.start) < MIN_CLIP_SEC) return { doc, at: rev ? k + 1 : k };
    if (round3(c.end - p) < MIN_CLIP_SEC) return { doc, at: rev ? k : k + 1 };
    const head = withPieceAudio({ ...c, end: round3(p) }, c.audio, !rev, rev);
    const tail = withPieceAudio({ ...c, id: newClipId(), start: round3(p) }, c.audio, rev, !rev);
    const next = [...clips];
    next.splice(k, 1, ...(rev ? [tail, head] : [head, tail]));
    return { doc: { ...doc, clips: next }, at: k + 1 };
  }
  const starts = clips.findIndex((c) => ownsTake(c) && Math.abs(c.start - p) <= EPS);
  if (starts >= 0) return { doc, at: isReversed(clips[starts]) ? starts + 1 : starts };
  const ends = clips.findIndex((c) => ownsTake(c) && Math.abs(c.end - p) <= EPS);
  if (ends >= 0) return { doc, at: isReversed(clips[ends]) ? ends : ends + 1 };
  let after = -1;
  let before = -1;
  clips.forEach((c, i) => {
    if (!ownsTake(c) || slotOf(c.start) !== slotOf(p)) return;
    if (c.start >= p && (after < 0 || c.start < clips[after].start)) after = i;
    if (c.end <= p && (before < 0 || c.end > clips[before].end)) before = i;
  });
  if (after >= 0) return { doc, at: after };
  if (before >= 0) return { doc, at: before + 1 };
  return null;
}

/** Puts clip pieces into the play order at source moment `p`, joining a piece with a clip it continues in the take. */
function insertAt(doc: EditDoc, pieces: ReadonlyArray<EditClip>, p: number): EditDoc | null {
  const placed = placeAt(doc, p);
  if (!placed || pieces.length === 0) return null;
  const taken = new Set(placed.doc.clips.map((c) => c.id));
  const fresh = pieces.map((c) => (taken.has(c.id) ? { ...c, id: newClipId() } : c));
  const clips = [...placed.doc.clips];
  clips.splice(placed.at, 0, ...fresh);
  let last = placed.at + fresh.length;
  if (joinable(clips[last - 1], clips[last])) { clips.splice(last - 1, 2, joinClips(clips[last - 1], clips[last])); last--; }
  if (joinable(clips[placed.at - 1], clips[placed.at])) clips.splice(placed.at - 1, 2, joinClips(clips[placed.at - 1], clips[placed.at]));
  return { ...doc, clips };
}

/**
 * The source moment just before word `t`: in the silence between it and the
 * word before; at the very start of its source when it is that source's first
 * word. `t` equal to the word count means after the last word: past the end of
 * its source, so it goes after that source's last clip.
 */
export function dropPoint(words: ReadonlyArray<TextWord>, t: number): number {
  if (t >= words.length) return (slotOf(words[words.length - 1].start) + 1) * SOURCE_STRIDE - 1;
  const w = words[t];
  const prev = t > 0 ? words[t - 1] : null;
  if (!prev || slotOf(prev.start) !== slotOf(w.start)) return slotOf(w.start) * SOURCE_STRIDE;
  return prev.end < w.start ? round3((prev.end + w.start) / 2) : round3(w.start);
}

/** True when some word of the same source before (dir -1) or after (dir 1) word `i` is kept. */
function keptBeside(words: ReadonlyArray<TextWord>, map: WordMap, i: number, dir: -1 | 1): boolean {
  for (let j = i + dir; j >= 0 && j < words.length && slotOf(words[j].start) === slotOf(words[i].start); j += dir) if (map.state[j] !== REMOVED) return true;
  return false;
}

/** The source stretch words `a..b` take with them when moved (see the top of the file); null when they are all cut. */
export function moveSpan(doc: EditDoc, words: ReadonlyArray<TextWord>, map: WordMap, a: number, b: number, opts?: TextOptions): { start: number; end: number; from: number; to: number } | null {
  const cut = wordsCut(words, map, a, b, opts);
  if (!cut) return null;
  const own = rangeAt(doc, opts?.duration ?? SOURCE_STRIDE, cut.start);
  const start = keptBeside(words, map, cut.from, -1) ? cut.start : Math.min(cut.start, own.at);
  const end = keptBeside(words, map, cut.to, 1) ? cut.end : Math.max(cut.end, round3(own.end));
  return { ...cut, start, end };
}

/** Clips the moved stretch sat between, next to each other again, become one clip when they continue each other in the take. */
function closeSeams(before: EditDoc, rest: EditDoc): EditDoc {
  const at = new Map(before.clips.map((c, i) => [c.id, i]));
  const kept = new Set(rest.clips.map((c) => c.id));
  const clips: EditClip[] = [];
  for (const c of rest.clips) {
    const last = clips[clips.length - 1];
    const ia = last ? at.get(last.id) : undefined;
    const ib = at.get(c.id);
    const gone = ia !== undefined && ib !== undefined && ib > ia + 1 && before.clips.slice(ia + 1, ib).every((x) => !kept.has(x.id) && !isFreeze(x));
    if (gone && joinable(last, c)) clips[clips.length - 1] = joinClips(last, c);
    else clips.push(c);
  }
  return clips.length === rest.clips.length ? rest : { ...rest, clips };
}

export type TextEditResult = { ok: true; doc: EditDoc; label: string } | { ok: false; message: string };

const plural = (n: number) => `${n} ${n === 1 ? 'word' : 'words'}`;
const FULL = 'This edit has as many cuts as it can hold.';

/** Moves source `start..end` to play at source moment `p`. */
export function moveStretch(doc: EditDoc, start: number, end: number, p: number): EditDoc | null {
  if (p >= start - EPS && p <= end + EPS) return null;
  const pieces = piecesOf(doc, start, end);
  const cut = cutSource(doc, start, end);
  if (!pieces.length || !cut) return null;
  const next = insertAt(closeSeams(doc, cut), pieces, p);
  if (!next) return null;
  const shape = (d: EditDoc) => d.clips.map((c) => `${c.start}:${c.end}:${c.speed ?? 1}:${c.reverse ? 1 : 0}:${c.hold ?? ''}`).join(',');
  return shape(next) === shape(doc) ? null : next;
}

/** Moves words `from..to` so they play just before word `target` (`target` = word count: after the last word). One undo step. */
export function moveWords(doc: EditDoc, words: ReadonlyArray<TextWord>, from: number, to: number, target: number, opts?: TextOptions): TextEditResult {
  const a = Math.min(from, to);
  const b = Math.max(from, to);
  if (target > a && target <= b) return { ok: false, message: 'Drop the words outside the selection.' };
  const cut = moveSpan(doc, words, mapWords(words, doc), a, b, opts);
  if (!cut) return { ok: false, message: 'Those words are cut from the edit. Restore them first.' };
  const next = moveStretch(doc, cut.start, cut.end, dropPoint(words, target));
  if (!next) return { ok: false, message: 'They already play there.' };
  if (next.clips.length > MAX_EDIT_CLIPS) return { ok: false, message: FULL };
  return { ok: true, doc: next, label: `Moved ${plural(cut.to - cut.from + 1)}` };
}

/** What Cut keeps for Paste: the source stretch it took out and the clip pieces that showed it. */
export interface HeldWords { start: number; end: number; pieces: EditClip[]; count: number; from: number; to: number }

/** Cut (for moving): the words leave the edit (the stretch a move takes, see moveSpan) and are held for Paste. */
export function cutWords(doc: EditDoc, words: ReadonlyArray<TextWord>, from: number, to: number, opts?: TextOptions): { ok: true; doc: EditDoc; label: string; held: HeldWords } | { ok: false; message: string } {
  const cut = moveSpan(doc, words, mapWords(words, doc), Math.min(from, to), Math.max(from, to), opts);
  if (!cut) return { ok: false, message: 'Those words are already cut.' };
  const pieces = piecesOf(doc, cut.start, cut.end);
  const next = cutSource(doc, cut.start, cut.end);
  if (!next || !pieces.length) return { ok: false, message: 'Keep at least one part of the take.' };
  const count = cut.to - cut.from + 1;
  return { ok: true, doc: next, label: `Cut ${plural(count)}`, held: { start: cut.start, end: cut.end, pieces, count, from: cut.from, to: cut.to } };
}

/** Paste: what Cut held plays just before word `target`. Refused when part of it is back in the edit meanwhile. */
export function pasteWords(doc: EditDoc, held: HeldWords, words: ReadonlyArray<TextWord>, target: number): TextEditResult {
  if (doc.clips.some((c) => ownsTake(c) && c.end > held.start + EPS && c.start < held.end - EPS)) return { ok: false, message: 'Part of what you cut plays again already. Cut it once more to move it.' };
  const next = insertAt(doc, held.pieces, dropPoint(words, target));
  if (!next) return { ok: false, message: 'Paste next to words that play in the edit.' };
  if (next.clips.length > MAX_EDIT_CLIPS) return { ok: false, message: FULL };
  return { ok: true, doc: next, label: `Pasted ${plural(held.count)}` };
}

export interface EditedRange { from: number; to: number }

/** Where words `from..to` play in the edit (EDITED seconds), merged where they play straight through. Empty when every one is cut. */
export function wordRanges(doc: EditDoc, words: ReadonlyArray<TextWord>, from: number, to: number): EditedRange[] {
  if (!words.length) return [];
  const a = Math.max(0, Math.min(from, to));
  const b = Math.min(words.length - 1, Math.max(from, to));
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = a; i <= b; i++) { lo = Math.min(lo, words[i].start); hi = Math.max(hi, words[i].end); }
  const out: EditedRange[] = [];
  for (const s of spans(doc)) {
    if (isFreeze(s.clip)) continue;
    const x = Math.max(s.clip.start, lo);
    const y = Math.min(s.clip.end, hi);
    if (y - x <= EPS) continue;
    const o1 = offsetAt(s.clip, x) ?? 0;
    const o2 = offsetAt(s.clip, y) ?? 0;
    out.push({ from: round3(s.from + Math.min(o1, o2)), to: round3(s.from + Math.max(o1, o2)) });
  }
  out.sort((p, q) => p.from - q.from);
  const merged: EditedRange[] = [];
  for (const r of out) {
    const last = merged[merged.length - 1];
    if (last && r.from <= last.to + 0.002) last.to = Math.max(last.to, r.to);
    else merged.push({ ...r });
  }
  return merged;
}

/** The words an EDITED range plays (every word whose middle it shows), first to last in take order; null when it shows none. */
export function wordsInRange(doc: EditDoc, words: ReadonlyArray<TextWord>, from: number, to: number): WordRange | null {
  const src = sourceRanges(doc.clips, Math.min(from, to), Math.max(from, to));
  if (!src.length) return null;
  let first = -1;
  let last = -1;
  for (let i = 0; i < words.length; i++) {
    const mid = (words[i].start + words[i].end) / 2;
    if (src.some((r) => mid >= r.start - EPS && mid <= r.end + EPS)) { if (first < 0) first = i; last = i; }
  }
  return first < 0 ? null : { from: first, to: last };
}

/**
 * Where the play order leaves the take's order: word index to the EDITED time
 * it plays at, for each kept word that does not play straight after the kept
 * word said before it (a moved sentence, a reordered clip, an added source
 * placed in the middle). Cuts alone never count.
 */
export function playJumps(words: ReadonlyArray<TextWord>, doc: EditDoc, map: WordMap = mapWords(words, doc)): Map<number, number> {
  const all = spans(doc);
  const next = new Int32Array(all.length + 1).fill(-1);
  for (let k = all.length - 1, after = -1; k >= 0; k--) { next[k] = after; if (ownsTake(all[k].clip)) after = k; }
  const byStart = all.filter((s) => ownsTake(s.clip)).sort((p, q) => p.clip.start - q.clip.start);
  const clipOf = (t: number): number => {
    let lo = 0;
    let hi = byStart.length - 1;
    let hit = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (byStart[mid].clip.start <= t + EPS) { hit = mid; lo = mid + 1; } else hi = mid - 1; }
    return hit >= 0 && byStart[hit].clip.end > t - EPS ? byStart[hit].index : -1;
  };
  const out = new Map<number, number>();
  let prev = -1;
  for (let i = 0; i < words.length; i++) {
    if (map.state[i] === REMOVED) continue;
    const k = clipOf(Math.min(words[i].end - EPS, words[i].start + EPS));
    if (k < 0) continue;
    if (prev >= 0 && k !== prev && next[prev] !== k) out.set(i, map.edited[i]);
    prev = k;
  }
  return out;
}

/** Shift+Cmd+arrow: the end (dir 1) or start (dir -1) of the sentence at word `i`; from an end already, the next sentence's. */
export function sentenceStep(words: ReadonlyArray<TextWord>, i: number, dir: -1 | 1): number {
  if (!words.length) return 0;
  const at = Math.max(0, Math.min(words.length - 1, i));
  const s = expandToSentence(words, at, at);
  if (dir > 0) return at < s.to ? s.to : at + 1 < words.length ? expandToSentence(words, at + 1, at + 1).to : at;
  return at > s.from ? s.from : at > 0 ? expandToSentence(words, at - 1, at - 1).from : 0;
}
