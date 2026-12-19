/**
 * Reading helpers for the editor's transcript: speaker turns, the word being
 * said, search, and turning a text selection into a range of words.
 * Everything is in SOURCE order (see lib/edit/text.ts).
 * Checked by lib/edit/__checks__/text.check.mjs.
 */

import type { TextWord } from './text';

export interface Turn { from: number; to: number; speaker?: string; start: number }
export interface WordRange { from: number; to: number }

const ENDS_SENTENCE = /[.!?]["')\]]*$/;
/** A pause this long starts a new paragraph even when the same person goes on. */
const TURN_PAUSE_SEC = 1.5;
/** A long monologue is broken at the next sentence end after this many words. */
const TURN_WORDS = 60;
const TURN_MAX_WORDS = 140;
const SENTENCE_MAX_WORDS = 200;

/** Paragraphs: a new one when someone else speaks, after a pause, or at a sentence end once it is long. */
export function toTurns(words: ReadonlyArray<TextWord>): Turn[] {
  const turns: Turn[] = [];
  let from = 0;
  for (let i = 1; i <= words.length; i++) {
    const prev = words[i - 1];
    const w = words[i];
    const count = i - from;
    const breakHere = !w || w.speaker !== prev.speaker || w.start - prev.end > TURN_PAUSE_SEC
      || (count >= TURN_WORDS && ENDS_SENTENCE.test(prev.text.trim())) || count >= TURN_MAX_WORDS;
    if (breakHere) { turns.push({ from, to: i - 1, speaker: words[from].speaker, start: words[from].start }); from = i; }
  }
  return turns;
}

/** Index of the turn holding word `i` (turns are in order and cover every word). */
export function turnOf(turns: ReadonlyArray<Turn>, i: number): number {
  let lo = 0;
  let hi = turns.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (turns[mid].from <= i) lo = mid; else hi = mid - 1;
  }
  return turns.length ? lo : -1;
}

/** The word being said at a source time: the last one that has started, unless it ended more than `lingerSec` ago. -1 when none. */
export function wordAtTime(words: ReadonlyArray<TextWord>, t: number, lingerSec = 0.35): number {
  let lo = 0;
  let hi = words.length - 1;
  let hit = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (words[mid].start <= t + 0.001) { hit = mid; lo = mid + 1; } else hi = mid - 1;
  }
  if (hit < 0) return -1;
  return t <= words[hit].end + lingerSec ? hit : -1;
}

export interface TextIndex {
  /** Every word in lower case without punctuation, joined by single spaces. */
  text: string;
  /** Where each word starts in `text`. */
  starts: Int32Array;
}

/** Lower case, punctuation off the ends, curly quotes straightened: "Don’t," and "don't" match. */
export function plain(text: string): string {
  return text.toLowerCase().replace(/[‘’]/g, "'").replace(/[^\p{L}\p{N}'%-]+/gu, ' ').replace(/(^|\s)['-]+|['-]+(?=\s|$)/g, '$1').trim().replace(/\s+/g, ' ');
}

export function buildIndex(words: ReadonlyArray<TextWord>): TextIndex {
  const starts = new Int32Array(words.length);
  const parts: string[] = new Array(words.length);
  let at = 0;
  for (let i = 0; i < words.length; i++) {
    // One word stays one token, so char positions map back to it.
    const p = plain(words[i].text).replace(/ /g, '');
    starts[i] = at;
    parts[i] = p;
    at += p.length + 1;
  }
  return { text: parts.join(' '), starts };
}

/** The word holding a character of `index.text`. */
function wordAtChar(index: TextIndex, at: number): number {
  let lo = 0;
  let hi = index.starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (index.starts[mid] <= at) lo = mid; else hi = mid - 1;
  }
  return lo;
}

/** The words a stretch of `index.text` (start inclusive, end exclusive) touches. Null when it is empty. */
export function wordRangeFromChars(index: TextIndex, start: number, end: number): WordRange | null {
  if (index.starts.length === 0 || end <= start) return null;
  const a = Math.max(0, Math.min(start, index.text.length - 1));
  const b = Math.max(a, Math.min(end - 1, index.text.length - 1));
  let from = wordAtChar(index, a);
  // A selection that starts on the space after a word starts at the next word.
  if (index.text[a] === ' ' && from < index.starts.length - 1) from++;
  const to = Math.max(from, wordAtChar(index, index.text[b] === ' ' ? Math.max(a, b - 1) : b));
  return { from, to };
}

/**
 * Every place the text is said, in order, without overlaps. Matches ignore
 * case and punctuation, cross word boundaries ("you know") and may start or
 * end inside a word ("pub" finds "pubsub"); the range covers whole words.
 */
export function findMatches(index: TextIndex, query: string, limit = 2000): WordRange[] {
  const q = plain(query);
  const out: WordRange[] = [];
  if (!q) return out;
  let at = index.text.indexOf(q);
  while (at >= 0 && out.length < limit) {
    const range = wordRangeFromChars(index, at, at + q.length);
    if (range) out.push(range);
    at = index.text.indexOf(q, at + q.length);
  }
  return out;
}

/** The match to show first: the first one at or after word `from`, else the first. -1 when there are none. */
export function matchFrom(matches: ReadonlyArray<WordRange>, from: number): number {
  if (matches.length === 0) return -1;
  const i = matches.findIndex((m) => m.to >= from);
  return i < 0 ? 0 : i;
}

/** Grows a range of words to whole sentences of the same speaker. */
export function expandToSentence(words: ReadonlyArray<TextWord>, from: number, to: number): WordRange {
  let a = Math.max(0, Math.min(from, to));
  let b = Math.min(words.length - 1, Math.max(from, to));
  if (words.length === 0) return { from: 0, to: 0 };
  const speaker = words[a].speaker;
  for (let n = 0; a > 0 && n < SENTENCE_MAX_WORDS; n++) {
    const prev = words[a - 1];
    if (prev.speaker !== speaker || ENDS_SENTENCE.test(prev.text.trim())) break;
    a--;
  }
  for (let n = 0; b < words.length - 1 && n < SENTENCE_MAX_WORDS; n++) {
    if (ENDS_SENTENCE.test(words[b].text.trim()) || words[b + 1].speaker !== words[b].speaker) break;
    b++;
  }
  return { from: a, to: b };
}

/** A few words either side of a range, for showing a suggestion in its sentence. */
export function context(words: ReadonlyArray<TextWord>, from: number, to: number, around = 5): { before: string; text: string; after: string } {
  const join = (a: number, b: number) => words.slice(Math.max(0, a), Math.max(0, b + 1)).map((w) => w.text.trim()).join(' ');
  return { before: join(from - around, from - 1), text: join(from, to), after: join(to + 1, Math.min(words.length - 1, to + around)) };
}
