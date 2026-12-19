'use client';

import type { EditDoc } from '@/lib/edit/doc';
import { deleteWords, MAX_EDIT_CLIPS, restoreWords, wordsCut, type TextOptions, type TextWord, type WordMap } from '@/lib/edit/text';
import type { WordRange } from '@/lib/edit/textSearch';

/** What the transcript panel does with the selected words. Each change is one named undo step. Find is useFind.ts, moving words useMoveWords.ts. */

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
