'use client';

import { useCallback, useMemo, useState, type RefObject } from 'react';
import type { EditDoc } from '@/lib/edit/doc';
import { deleteWords, MAX_EDIT_CLIPS, restoreWords, wordsCut, type TextOptions, type TextWord, type WordMap } from '@/lib/edit/text';
import { findMatches, matchFrom, type TextIndex, type WordRange } from '@/lib/edit/textSearch';
import type { TranscriptViewHandle, WordSelection } from './TranscriptView';

/** What the transcript panel does with the selected words, and its search. Each change is one named undo step. */

export const plural = (n: number) => `${n} ${n === 1 ? 'word' : 'words'}`;

interface ActionArgs {
  words: ReadonlyArray<TextWord>;
  doc: EditDoc;
  map: WordMap;
  opts: TextOptions;
  range: WordRange | null;
  counts: { kept: number; removed: number; partial: number } | null;
  onChange: (next: EditDoc, label: string) => void;
  say: (text: string) => void;
}

export function useWordActions({ words, doc, map, opts, range, counts, onChange, say }: ActionArgs) {
  const remove = () => {
    if (!range || !counts) return;
    const n = counts.kept + counts.partial;
    if (n === 0) { say('Those words are already removed.'); return; }
    if (!wordsCut(words, map, range.from, range.to, opts)) { say('There is no sound of its own under that word. Select the word next to it too.'); return; }
    const next = deleteWords(doc, words, range.from, range.to, opts);
    if (!next) { say('Keep at least one part of the take.'); return; }
    if (next.clips.length > MAX_EDIT_CLIPS) { say('This edit has as many cuts as it can hold.'); return; }
    onChange(next, `Removed ${plural(n)}`);
    say(`Removed ${plural(n)}. Press R to restore.`);
  };
  const restore = () => {
    if (!range || !counts) return;
    const n = counts.removed + counts.partial;
    const next = n > 0 ? restoreWords(doc, words, range.from, range.to, opts) : null;
    if (!next) { say('Nothing here is removed.'); return; }
    onChange(next, `Restored ${plural(n)}`);
    say(`Restored ${plural(n)}.`);
  };
  const copy = () => {
    if (!range) return;
    void navigator.clipboard?.writeText(words.slice(range.from, range.to + 1).map((w) => w.text.trim()).join(' ')).then(() => say('Copied.'), () => undefined);
  };
  return { remove, restore, copy };
}

/** Find in the transcript: the matches, which one is shown, and stepping. Showing a match selects it, so Remove acts on it. */
export function useSearch(index: TextIndex, view: RefObject<TranscriptViewHandle | null>, select: (s: WordSelection) => void, from: number) {
  const [query, setQuery] = useState('');
  const [matchAt, setMatchAt] = useState(-1);
  const matches = useMemo(() => findMatches(index, query), [index, query]);
  const show = useCallback((i: number, list: ReadonlyArray<WordRange>) => {
    setMatchAt(i);
    const m = list[i];
    if (!m) return;
    select({ anchor: m.from, focus: m.to });
    view.current?.scrollToWord(m.from);
  }, [select, view]);
  const onQuery = (q: string) => {
    setQuery(q);
    const list = findMatches(index, q);
    if (list.length) show(matchFrom(list, from), list); else setMatchAt(-1);
  };
  const step = (dir: -1 | 1) => { if (matches.length) show((Math.max(0, matchAt) + dir + matches.length) % matches.length, matches); };
  return { query, matches, matchAt, onQuery, step };
}
