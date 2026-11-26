/**
 * The transcript side of comparing two edits: every word the one edit plays
 * and the other does not, read in take order and grouped into one paragraph
 * per speaker turn, as Google Docs shows suggestions (struck for removed,
 * highlighted for added) and Descript shows cut words. Words neither edit
 * plays are left out; long unchanged stretches are shortened to a few words
 * of context on each side of a change.
 * Pure; checked by lib/edit/__checks__/version-compare.check.mjs.
 */

import type { EditDoc } from './doc';
import { mapWords, REMOVED, type TextWord } from './text';

/** `same`: played in both. `cut`: played before only. `restored`: played after only. `skip`: unchanged words left out. */
export type WordMark = 'same' | 'cut' | 'restored' | 'skip';
/** A run of words with one mark; `start`/`end` SOURCE seconds; `from`/`to` word indexes. `count` is the words a skip stands for. */
export interface DiffRun { mark: WordMark; text: string; start: number; end: number; from: number; to: number; count?: number }
export interface DiffParagraph { speaker: string; start: number; runs: DiffRun[] }
export interface WordDiff { paragraphs: DiffParagraph[]; cutWords: number; restoredWords: number }

const kept = (s: number) => s !== REMOVED;

/** The mark of each word, or null when neither edit plays it. */
export function wordMarks(words: ReadonlyArray<TextWord>, before: EditDoc, after: EditDoc): Array<WordMark | null> {
  const a = mapWords(words, before).state;
  const b = mapWords(words, after).state;
  return words.map((_, i) => {
    const ka = kept(a[i]);
    const kb = kept(b[i]);
    if (ka && kb) return 'same';
    if (ka) return 'cut';
    if (kb) return 'restored';
    return null;
  });
}

function addWord(p: DiffParagraph, w: TextWord, i: number, mark: WordMark): void {
  const last = p.runs[p.runs.length - 1];
  if (last && last.mark === mark && last.to === i - 1) {
    last.text = `${last.text} ${w.text}`;
    last.end = w.end;
    last.to = i;
    return;
  }
  p.runs.push({ mark, text: w.text, start: w.start, end: w.end, from: i, to: i });
}

/** Every paragraph that holds a change, its runs in take order. */
export function diffWords(words: ReadonlyArray<TextWord>, before: EditDoc, after: EditDoc, context = 8): WordDiff {
  const marks = wordMarks(words, before, after);
  const all: DiffParagraph[] = [];
  let cutWords = 0;
  let restoredWords = 0;
  let cur: DiffParagraph | null = null;
  words.forEach((w, i) => {
    const mark = marks[i];
    if (mark === null) return;
    const speaker = w.speaker ?? '';
    if (!cur || cur.speaker !== speaker) { cur = { speaker, start: w.start, runs: [] }; all.push(cur); }
    if (mark === 'cut') cutWords++;
    if (mark === 'restored') restoredWords++;
    addWord(cur, w, i, mark);
  });
  const paragraphs = all.filter((p) => p.runs.some((r) => r.mark !== 'same')).map((p) => ({ ...p, runs: withContext(p.runs, words, context) }));
  return { paragraphs, cutWords, restoredWords };
}

const spanText = (words: ReadonlyArray<TextWord>, from: number, to: number) => words.slice(from, to + 1).map((w) => w.text).join(' ');

/** An unchanged run longer than twice `n` words keeps `n` words next to each change and stands for the rest with a skip. */
export function withContext(runs: ReadonlyArray<DiffRun>, words: ReadonlyArray<TextWord>, n: number): DiffRun[] {
  const out: DiffRun[] = [];
  runs.forEach((r, k) => {
    const size = r.to - r.from + 1;
    const head = k > 0 ? n : 0;
    const tail = k < runs.length - 1 ? n : 0;
    if (r.mark !== 'same' || size <= head + tail + 2) { out.push(r); return; }
    const piece = (from: number, to: number): DiffRun => ({ mark: 'same', text: spanText(words, from, to), start: words[from].start, end: words[to].end, from, to });
    if (head) out.push(piece(r.from, r.from + head - 1));
    const skipFrom = r.from + head;
    const skipTo = r.to - tail;
    out.push({ mark: 'skip', text: '', start: words[skipFrom].start, end: words[skipTo].end, from: skipFrom, to: skipTo, count: skipTo - skipFrom + 1 });
    if (tail) out.push(piece(r.to - tail + 1, r.to));
  });
  return out;
}
