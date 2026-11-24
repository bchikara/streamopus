'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { WordChange } from '@/lib/edit/captionFixes';
import { spoken, type EditDoc } from '@/lib/edit/doc';
import { MAX_EDIT_CLIPS, type TextOptions, type TextWord } from '@/lib/edit/text';
import { buildFindIndex, findAll, firstFrom, removeMatches, replaceChanges, type FindMatch, type FindOptions } from '@/lib/edit/textFind';
import type { TranscriptViewHandle, WordSelection } from './TranscriptView';

/**
 * Find and replace in the transcript (lib/edit/textFind.ts): the query and its
 * options, the matches, which one is shown (showing a match selects it, so
 * Delete, Cut and the timeline act on it), Replace and Replace all (word
 * fixes of the take's transcript, like the Captions panel's), and Remove all
 * (one undo step, after a review list).
 */

/** Saves word fixes to each source's transcript; null when saved, else the reason. */
export type CorrectWords = (changes: WordChange[]) => Promise<string | null>;
/** The server takes up to this many fixes in one request (transcriptCorrectionController MAX_CORRECTIONS). */
const MAX_FIXES = 2000;

interface Args {
  words: ReadonlyArray<TextWord>;
  doc: EditDoc;
  opts: TextOptions;
  view: RefObject<TranscriptViewHandle | null>;
  select: (s: WordSelection) => void;
  /** Where to start showing matches: the selection or the playhead word. */
  from: number;
  onChange: (next: EditDoc, label: string) => void;
  onCorrect?: CorrectWords;
  say: (text: string, undo?: () => void) => void;
}

const quoted = (q: string) => `“${q.trim()}”`;

export function useFind({ words, doc, opts, view, select, from, onChange, onCorrect, say }: Args) {
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<FindOptions>({});
  const [at, setAt] = useState(-1);
  const [busy, setBusy] = useState(false);
  const index = useMemo(() => buildFindIndex(words), [words]);
  const matches = useMemo(() => findAll(index, query, options), [index, query, options]);
  const current = matches.length ? Math.min(Math.max(0, at), matches.length - 1) : -1;

  const show = useCallback((i: number, list: ReadonlyArray<FindMatch>) => {
    setAt(i);
    const m = list[i];
    if (!m) return;
    select({ anchor: m.from, focus: m.to });
    view.current?.scrollToWord(m.from);
  }, [select, view]);
  const research = (q: string, o: FindOptions) => {
    const list = findAll(index, q, o);
    if (list.length) show(firstFrom(list, from), list); else setAt(-1);
  };
  const onQuery = (q: string) => { setQuery(q); research(q, options); };
  const setOption = (key: keyof FindOptions, on: boolean) => { const o = { ...options, [key]: on }; setOptions(o); research(query, o); };
  const step = (dir: -1 | 1) => { if (matches.length) show((current + dir + matches.length) % matches.length, matches); };

  /** Fixes the spelling of one match (the one shown) or all of them; the times and the edit do not change. */
  const replace = async (typed: string, all: boolean) => {
    if (!onCorrect || busy || current < 0) return;
    const chosen = all ? matches : [matches[current]];
    const made = replaceChanges(words, index, chosen, typed);
    if (made.changes.length === 0) { say(made.why ?? 'Nothing to change.'); return; }
    const changes = made.changes.slice(0, MAX_FIXES);
    setBusy(true);
    const problem = await onCorrect(changes);
    setBusy(false);
    if (problem) { say(problem); return; }
    const done = all ? chosen.length - made.skipped : 1;
    const left = made.skipped ? ` ${made.skipped} left: ${made.why}` : '';
    const back = changes.map((c) => ({ i: c.i, from: c.to, to: c.from }));
    say(`Replaced ${done === 1 ? 'one match' : `${done} matches`} with ${quoted(typed)} in the transcript.${left}`, () => { void onCorrect(back).then((p) => say(p ?? 'Replace undone.')); });
    if (!all) show(Math.min(current, Math.max(0, matches.length - 2)), matches.filter((_, k) => k !== current));
  };

  /** Cuts the chosen matches from the edit: one undo step. */
  const removeChosen = (chosen: ReadonlyArray<FindMatch>) => {
    const made = removeMatches(doc, words, chosen, opts);
    if (!made) { say('Those matches are already cut.'); return false; }
    if (made.doc.clips.length > MAX_EDIT_CLIPS) { say('This edit has as many cuts as it can hold.'); return false; }
    onChange(made.doc, `Removed ${made.places === 1 ? 'one match' : `${made.places} matches`} of ${quoted(query)}`);
    say(`Removed ${made.places === 1 ? 'one match' : `${made.places} matches`} (${spoken(made.seconds)}). Undo brings them all back.${made.skipped ? ` ${made.skipped} left in place: the edit holds no more cuts.` : ''}`);
    return true;
  };

  return { query, options, matches, current, busy, onQuery, setOption, step, replace, removeChosen, canReplace: Boolean(onCorrect) };
}

export type FindState = ReturnType<typeof useFind>;

const FIND_EVENT = 'cue:transcript-find';
let findAsked = false;

/** Cmd/Ctrl+F anywhere in the editor (keys/actions.ts): the transcript's find box takes the focus, as soon as the panel is open. */
export function requestTranscriptFind(): void {
  findAsked = true;
  window.dispatchEvent(new Event(FIND_EVENT));
}

export function useFindRequest(focus: () => void): void {
  const live = useRef(focus);
  live.current = focus;
  useEffect(() => {
    const run = () => { findAsked = false; window.setTimeout(() => live.current(), 0); };
    if (findAsked) run();
    window.addEventListener(FIND_EVENT, run);
    return () => window.removeEventListener(FIND_EVENT, run);
  }, []);
}
