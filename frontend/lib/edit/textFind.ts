/**
 * Find and replace in the editor's transcript: matches with Match case and
 * Whole words, Replace (a spelling fix of the transcript's words, saved like
 * every word fix, PATCH /api/recordings/:id/transcript/words) and Remove all
 * (every match cut from the edit as one change, the same cut as deleting the
 * words by hand).
 *
 * Matching (Descript's Search in script and every text editor's find bar):
 * case and the punctuation around words are ignored unless Match case is on,
 * a phrase matches across a comma or a dash between its words ("you know"
 * finds "you, know"), and without Whole words a match may start or end inside
 * a word ("pub" finds "pubsub"). A match always covers whole words for
 * cutting; Replace changes only the matched letters and keeps each word's own
 * punctuation ("you, know" replaced by "ya know" gives "ya, know").
 * Checked by lib/edit/__checks__/text-edit.check.mjs.
 */

import { applySuggestions, type FillerSuggestion } from './cleanup';
import type { EditDoc } from './doc';
import type { WordChange } from './captionFixes';
import { REMOVED, type TextOptions, type TextWord, type WordMap } from './text';

export interface FindOptions { matchCase?: boolean; wholeWord?: boolean }

/** One match: words `from..to`, starting `head` characters into the first word's letters and ending `tail` characters into the last word's (exclusive). */
export interface FindMatch { from: number; to: number; head: number; tail: number }

interface Token { text: string; /** Where each kept character sits in the word's own text. */ at: number[] }

const KEEP = /[\p{L}\p{N}'%-]/u;
const EDGE = /['-]/;

/** A word's letters, digits, apostrophes, hyphens and %, curly quotes straightened, apostrophes and hyphens off its ends. */
export function tokenOf(text: string): Token {
  const chars: string[] = [];
  const at: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] === '’' || text[i] === '‘' ? "'" : text[i];
    if (KEEP.test(ch)) { chars.push(ch); at.push(i); }
  }
  let a = 0;
  let b = chars.length;
  while (a < b && EDGE.test(chars[a])) a++;
  while (b > a && EDGE.test(chars[b - 1])) b--;
  return { text: chars.slice(a, b).join(''), at: at.slice(a, b) };
}

/** Lower case one character at a time, so positions never move (a character whose lower case is longer is kept as it is). */
function lower(s: string): string {
  let out = '';
  for (const ch of s) { const l = ch.toLowerCase(); out += l.length === ch.length ? l : ch; }
  return out;
}

export interface FindIndex {
  tokens: Token[];
  /** Every word with letters, joined by single spaces (words with none, like a dash, are left out). */
  text: string;
  lower: string;
  /** Where each listed word starts in `text`, and which word it is. */
  starts: number[];
  word: number[];
}

export function buildFindIndex(words: ReadonlyArray<TextWord>): FindIndex {
  const tokens = words.map((w) => tokenOf(w.text));
  const parts: string[] = [];
  const starts: number[] = [];
  const word: number[] = [];
  let at = 0;
  tokens.forEach((t, i) => {
    if (!t.text) return;
    starts.push(at);
    word.push(i);
    parts.push(t.text);
    at += t.text.length + 1;
  });
  const text = parts.join(' ');
  return { tokens, text, lower: lower(text), starts, word };
}

/** The listed word holding a character of `index.text` (its place in `starts`). */
function slotAt(index: FindIndex, ch: number): number {
  let lo = 0;
  let hi = index.starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (index.starts[mid] <= ch) lo = mid; else hi = mid - 1;
  }
  return lo;
}

/** What is searched for, the same way the words were read: each typed word's letters, joined by single spaces. */
export function queryOf(query: string): string {
  return query.split(/\s+/).map((q) => tokenOf(q).text).filter(Boolean).join(' ');
}

/** Every match, in order, without overlaps (at most `limit`). */
export function findAll(index: FindIndex, query: string, opts: FindOptions = {}, limit = 2000): FindMatch[] {
  const q0 = queryOf(query);
  const out: FindMatch[] = [];
  if (!q0 || index.starts.length === 0) return out;
  const hay = opts.matchCase ? index.text : index.lower;
  const q = opts.matchCase ? q0 : lower(q0);
  let at = hay.indexOf(q);
  while (at >= 0 && out.length < limit) {
    const end = at + q.length;
    const whole = (at === 0 || hay[at - 1] === ' ') && (end === hay.length || hay[end] === ' ');
    if (opts.wholeWord && !whole) { at = hay.indexOf(q, at + 1); continue; }
    const a = slotAt(index, at);
    const b = slotAt(index, end - 1);
    out.push({ from: index.word[a], to: index.word[b], head: at - index.starts[a], tail: end - index.starts[b] });
    at = hay.indexOf(q, end);
  }
  return out;
}

/** The first match at or after word `from` (else the first); -1 when there are none. */
export function firstFrom(matches: ReadonlyArray<FindMatch>, from: number): number {
  if (matches.length === 0) return -1;
  const i = matches.findIndex((m) => m.to >= from);
  return i < 0 ? 0 : i;
}

/** The longest a word may be (backend transcriptCorrectionController MAX_WORD_CHARS). */
export const MAX_WORD_CHARS = 60;

export interface Replaced { changes: WordChange[]; /** Matches left as they were, and why (the first reason). */ skipped: number; why?: string }

/**
 * The word fixes that replace the given matches with `typed`. Each typed word
 * takes the place of one matched word, in order; extra typed words go with the
 * last matched word. Typing fewer words than a match has would leave a word
 * empty, so that match is skipped (remove it instead). Two matches inside the
 * same word: only the first is replaced.
 */
export function replaceChanges(words: ReadonlyArray<TextWord>, index: FindIndex, matches: ReadonlyArray<FindMatch>, typed: string): Replaced {
  const reps = typed.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const out: WordChange[] = [];
  const touched = new Set<number>();
  let skipped = 0;
  let why: string | undefined;
  const skip = (reason: string) => { skipped++; why ??= reason; };
  for (const m of matches) {
    const list: number[] = [];
    for (let i = m.from; i <= m.to; i++) if (index.tokens[i].text) list.push(i);
    if (reps.length === 0) { skip('Type what to replace it with, or use Remove all to cut it.'); continue; }
    if (reps.length < list.length) { skip(`Type at least ${list.length} words: each word found needs one. To drop a word, cut it instead.`); continue; }
    if (list.some((i) => touched.has(i))) { skip('Two matches share a word; replace again for the rest.'); continue; }
    const made: WordChange[] = [];
    list.forEach((wi, k) => {
      const tok = index.tokens[wi];
      const s = k === 0 ? m.head : 0;
      const e = k === list.length - 1 ? m.tail : tok.text.length;
      const orig = words[wi].text;
      const piece = k === list.length - 1 ? reps.slice(k).join(' ') : reps[k];
      const next = (orig.slice(0, tok.at[s]) + piece + orig.slice(tok.at[e - 1] + 1)).trim();
      if (next !== orig.trim()) made.push({ i: wi, from: orig, to: next });
    });
    if (made.some((c) => Array.from(c.to).length > MAX_WORD_CHARS)) { skip(`A word can be up to ${MAX_WORD_CHARS} characters.`); continue; }
    list.forEach((i) => touched.add(i));
    out.push(...made);
  }
  return { changes: out, skipped, why };
}

/** True when every word of the match is already cut from the edit. */
export const isOut = (map: WordMap, m: FindMatch) => { for (let i = m.from; i <= m.to; i++) if (map.state[i] !== REMOVED) return false; return true; };

export interface RemovedAll { doc: EditDoc; places: number; seconds: number; skipped: number }

/**
 * Cuts every chosen match from the edit as one new document (one undo step),
 * each with the same edges as deleting those words by hand. Matches already
 * cut are passed over. Null when nothing changes.
 */
export function removeMatches(doc: EditDoc, words: ReadonlyArray<TextWord>, matches: ReadonlyArray<FindMatch>, opts?: TextOptions): RemovedAll | null {
  const asCuts: FillerSuggestion[] = matches.map((m, k) => ({ id: `find${k}`, kind: 'filler', text: '', start: words[m.from]?.start ?? 0, end: words[m.to]?.end ?? 0, wordIndex: m.from, wordCount: m.to - m.from + 1 }));
  const made = applySuggestions(doc, words, asCuts, opts);
  return made ? { doc: made.doc, places: made.places, seconds: made.seconds, skipped: made.skipped } : null;
}
