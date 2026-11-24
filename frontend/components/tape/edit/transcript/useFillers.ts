'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { EditDoc } from '@/lib/edit/doc';
import { fillerStarts } from '@/lib/edit/speakers';
import { deleteWords, KEPT, MAX_EDIT_CLIPS, PARTIAL, type TextOptions, type TextWord, type WordMap } from '@/lib/edit/text';

/**
 * Filler words shown in the text itself ("Show fillers"), found by the same
 * finder as Clean up (backend utils/cleanupDetect.ts, sent with the
 * transcript). Descript's "Show filler words" dims and underlines them in
 * the script, and each can go with one click; here that click is the
 * ordinary cut of those words, so the editor's undo brings it back.
 */

const STORE_KEY = 'cue:transcript-fillers';

function remembered(): boolean {
  try { return window.localStorage.getItem(STORE_KEY) === '1'; } catch { return false; }
}

/** Whether fillers are shown, remembered per browser (a convenience only). */
export function useShowFillers(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(false);
  // Read after mounting, so the server's page and the first browser render agree.
  useEffect(() => { if (remembered()) setOn(true); }, []);
  const set = useCallback((v: boolean) => {
    setOn(v);
    try { window.localStorage.setItem(STORE_KEY, v ? '1' : '0'); } catch { /* private window or blocked storage: the toggle still works for this visit */ }
  }, []);
  return [on, set];
}

/** Word index to the first word of its filler (-1: not a filler), and each filler's word count by its first word. */
export function useFillerLookup(count: number, ranges: ReadonlyArray<readonly [number, number]> | undefined, on: boolean) {
  return useMemo(() => {
    if (!on || !ranges?.length) return null;
    const lengths = new Map<number, number>();
    for (const [from, n] of ranges) lengths.set(from, Math.max(1, n));
    return { starts: fillerStarts(count, ranges), lengths };
  }, [count, ranges, on]);
}

export type FillerLookup = NonNullable<ReturnType<typeof useFillerLookup>>;

interface RemoveArgs {
  words: ReadonlyArray<TextWord>;
  doc: EditDoc;
  map: WordMap;
  opts: TextOptions;
  fillers: FillerLookup | null;
  onChange: (next: EditDoc, label: string) => void;
  say: (text: string) => void;
}

/** Cuts the filler that word `i` is part of: one named undo step, like Delete on those words. */
export function useRemoveFiller({ words, doc, map, opts, fillers, onChange, say }: RemoveArgs) {
  return useCallback((i: number) => {
    const from = fillers?.starts[i] ?? -1;
    if (from < 0) return;
    const to = from + (fillers?.lengths.get(from) ?? 1) - 1;
    let kept = false;
    for (let k = from; k <= to; k++) if (map.state[k] === KEPT || map.state[k] === PARTIAL) kept = true;
    if (!kept) { say('That filler is already cut.'); return; }
    const next = deleteWords(doc, words, from, to, opts);
    if (!next) { say('Keep at least one part of the take.'); return; }
    if (next.clips.length > MAX_EDIT_CLIPS) { say('This edit has as many cuts as it can hold.'); return; }
    const text = words.slice(from, to + 1).map((w) => w.text.trim()).join(' ');
    onChange(next, `Removed filler “${text}”`);
    say(`Removed “${text}”. Undo brings it back.`);
  }, [words, doc, map, opts, fillers, onChange, say]);
}
