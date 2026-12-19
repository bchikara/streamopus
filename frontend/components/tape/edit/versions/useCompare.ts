'use client';

import { useEffect, useMemo, useState } from 'react';
import type { EditDoc } from '@/lib/edit/doc';
import { compareRanges, type RangeDiff } from '@/lib/edit/compareRanges';
import { diffWords, type WordDiff } from '@/lib/edit/compareWords';
import { settingChanges, type ChangeItem } from '@/lib/edit/compareSettings';
import { getVersion } from '@/lib/edit/versionsApi';
import { logger } from '@/lib/logger';
import type { TextWord } from '@/lib/edit/text';
import { useEditWords, type WordSource } from '../captions/takeWords';
import type { Editor } from '../editor';

/**
 * The two sides of a comparison and what differs between them, worked out
 * here in the browser from the two edit documents. A side is 'now' (the edit
 * as it is on screen) or a version id; versions never change, so each is
 * fetched once per page.
 */

export const NOW = 'now';
type Loaded = EditDoc | 'loading' | 'failed';
const kept = new Map<string, EditDoc>();

function useSideDoc(editId: string, side: string, now: EditDoc): Loaded {
  const key = `${editId}:${side}`;
  const [got, setGot] = useState<Loaded>(() => (side === NOW ? now : kept.get(key) ?? 'loading'));
  useEffect(() => {
    if (side === NOW) return;
    const have = kept.get(key);
    if (have) { setGot(have); return; }
    setGot('loading');
    let alive = true;
    void getVersion(editId, side).then((v) => {
      if (v) kept.set(key, v.doc); else logger.warn('Version could not be read for compare', { editId, side });
      if (alive) setGot(v ? v.doc : 'failed');
    });
    return () => { alive = false; };
  }, [editId, side, key]);
  return side === NOW ? now : got;
}

/** The take and every added source either side plays from, so words of a source only one side uses still show. */
function wordSourcesOf(main: WordSource, a: Loaded, b: Loaded): WordSource[] {
  const seen = new Map<string, WordSource>([[main.id, main]]);
  for (const d of [a, b]) if (typeof d === 'object') for (const s of d.sources ?? []) if (!seen.has(s.id)) seen.set(s.id, { id: s.id, at: s.at });
  return [...seen.values()];
}

export interface Comparison {
  before: Loaded; after: Loaded;
  ranges: RangeDiff | null; items: ChangeItem[];
  words: WordDiff | null; wordsState: 'loading' | 'ready' | 'none' | 'failed';
  allWords: ReadonlyArray<TextWord>;
}

export function useCompare(editor: Editor, beforeSide: string, afterSide: string): Comparison {
  const now = editor.store.doc;
  const before = useSideDoc(editor.editId, beforeSide, now);
  const after = useSideDoc(editor.editId, afterSide, now);
  const list = useMemo(() => wordSourcesOf(editor.wordSources[0] ?? { id: editor.source.recordingId, at: 0 }, before, after), [editor.wordSources, editor.source.recordingId, before, after]);
  const { load } = useEditWords(list);
  const allWords = load.state === 'ready' ? load.words : NO_WORDS;
  const { people, name } = editor.sources;
  const diff = useMemo(() => {
    if (typeof before !== 'object' || typeof after !== 'object') return { ranges: null, items: [], words: null };
    const names = { person: (id: string) => people.find((p) => p.id === id)?.name ?? 'Someone', source: (id: string) => name(id) };
    return { ranges: compareRanges(before, after), items: settingChanges(before, after, names), words: allWords.length ? diffWords(allWords, before, after) : null };
  }, [before, after, allWords, people, name]);
  const wordsState = load.state === 'ready' ? 'ready' : load.state === 'none' ? 'none' : load.state;
  return { before, after, ...diff, wordsState, allWords };
}

const NO_WORDS: TextWord[] = [];
