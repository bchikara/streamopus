'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { EditDoc } from '@/lib/edit/doc';
import { spoken } from '@/lib/edit/doc';
import { countStates, mapWords, type TextOptions, type TextWord } from '@/lib/edit/text';
import { buildIndex, toTurns, wordAtTime } from '@/lib/edit/textSearch';
import { BTN_PRIMARY_SM, BTN_SECONDARY, KBD, SEGMENT, SEGMENTED } from '@/components/tape/ui';
import { CleanupView } from './CleanupView';
import { SearchBar } from './SearchBar';
import { TranscriptView, type TranscriptViewHandle, type WordSelection } from './TranscriptView';
import { useCleanup, type CleanupFetcher } from './useCleanup';
import { plural, useSearch, useWordActions } from './usePanelActions';

/**
 * Edit by reading. The take's transcript, by speaker turn; deleting words
 * cuts their time out of the edit (lib/edit/text.ts decides where the cut
 * edges go so no word is clipped), removed words stay struck through and can
 * be restored, search steps through matches, and "Clean up" offers filler
 * words, retakes, silences and long still pauses for review, across every
 * source of the edit.
 *
 * The pattern is Descript's and Riverside's text editing: the text IS the
 * timeline, a cut is never hidden, and nothing asks for confirmation because
 * everything can be brought back (struck-through text here, undo in the
 * editor). Always shown in the order things were said, whatever order the
 * clips play in.
 *
 * Self-contained: no fetching, no player. Everything comes in as props, and
 * every change goes out through `onChange(nextDoc, label)` as one undo step.
 *
 * Seams, deliberately not built here:
 * - Correcting a word's text: built in the Captions panel (PATCH
 *   /api/recordings/:id/transcript/words, captions/takeWords.ts); corrected
 *   words reach this panel through useTranscriptData's `cue:transcript-words`
 *   listener. Correcting here too would go in TurnRow.tsx, calling the same
 *   `correctWords`.
 * - Renaming speakers: `speakers` maps a word's speaker label to the name to
 *   show; renaming is the caller's to store.
 * - Other languages: turns, search and silences work for any language; the
 *   filler list is English only (backend utils/cleanupDetect.ts).
 */

export interface TranscriptPanelProps {
  /** The take's words in the order they were said, SOURCE seconds. */
  words: ReadonlyArray<TextWord>;
  doc: EditDoc;
  /** One finished change: the next document and the name of the undo step ("Removed 12 words"). */
  onChange: (nextDoc: EditDoc, label: string) => void;
  /** Where the playhead is, in SOURCE seconds. */
  currentSourceTime: number;
  onSeek: (sourceSec: number) => void;
  /** Speaker label (as in `words[].speaker`) to the name to show. A label with no entry is shown as it is. */
  speakers?: Readonly<Record<string, string>>;
  /** Length of the take, so the last word's cut and trailing silence are placed right. */
  duration?: number;
  /** Clean-up suggestions, fetched by the caller. Without it the Clean up tab is not shown. */
  cleanup?: CleanupFetcher;
  /** "Play" in the clean-up review: jump to a source time and start playing. Falls back to `onSeek`. */
  onPlayFrom?: (sourceSec: number) => void;
  /** Silence left beside a kept word when cutting, 0.03 to 0.08 s (0.05 when not given). */
  minKeepSec?: number;
  /** Said in place of the text when there are no words (no transcript yet, or nobody speaks). Silences can still be cleaned up. */
  emptyNote?: string;
  /** The name of the added source a moment of the source axis is in (null for the take), shown on clean-up items. */
  sourceOf?: (sourceSec: number) => string | null;
}

type Tab = 'transcript' | 'cleanup';

function useNotice(): [string, (text: string) => void] {
  const [text, setText] = useState('');
  useEffect(() => { if (!text) return; const t = window.setTimeout(() => setText(''), 3200); return () => window.clearTimeout(t); }, [text]);
  return [text, setText];
}

export function TranscriptPanel({ words, doc, onChange, currentSourceTime, onSeek, speakers, duration, cleanup, onPlayFrom, minKeepSec, emptyNote, sourceOf }: TranscriptPanelProps) {
  const uid = useId();
  const [tab, setTab] = useState<Tab>('transcript');
  const [selection, setSelection] = useState<WordSelection | null>(null);
  const [notice, say] = useNotice();
  const view = useRef<TranscriptViewHandle | null>(null);
  const searchInput = useRef<HTMLInputElement | null>(null);
  const found = useCleanup(cleanup);

  const map = useMemo(() => mapWords(words, doc), [words, doc]);
  const turns = useMemo(() => toTurns(words), [words]);
  const index = useMemo(() => buildIndex(words), [words]);
  const opts: TextOptions = useMemo(() => ({ duration, minKeepSec }), [duration, minKeepSec]);
  const active = wordAtTime(words, currentSourceTime);
  const nameOf = useCallback((speaker: string | undefined) => (speaker ? speakers?.[speaker] ?? speaker : null), [speakers]);

  const range = selection && words.length ? { from: Math.min(selection.anchor, selection.focus), to: Math.min(words.length - 1, Math.max(selection.anchor, selection.focus)) } : null;
  const counts = range ? countStates(map, range.from, range.to) : null;

  const search = useSearch(index, view, setSelection, Math.max(0, range?.from ?? active));
  const { matches, matchAt } = search;
  const { remove, restore, copy } = useWordActions({ words, doc, map, opts, range, counts, onChange, say });
  const find = () => { searchInput.current?.focus(); searchInput.current?.select(); };

  const empty = words.length === 0;
  const note = <p className="min-h-0 flex-1 p-4 text-[14px] leading-relaxed text-[#4A4E55]">{emptyNote ?? 'Nobody says anything in this take, so there is no text to edit.'}</p>;
  if (empty && !cleanup) return note;
  const seconds = range ? Math.max(0, words[range.to].end - words[range.from].start) : 0;
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="transcript-panel">
      <div className="space-y-2 border-b border-[#E3E5E8] bg-white p-2.5">
        {cleanup && (
          <div className={SEGMENTED} role="group" aria-label="Transcript or clean up">
            <button type="button" aria-pressed={tab === 'transcript'} onClick={() => setTab('transcript')} className={`${SEGMENT} flex-1 !px-3 !text-[13px]`}>Transcript</button>
            <button type="button" aria-pressed={tab === 'cleanup'} onClick={() => setTab('cleanup')} className={`${SEGMENT} flex-1 !px-3 !text-[13px]`}>Clean up</button>
          </div>
        )}
        {tab === 'transcript' && !empty && <SearchBar input={searchInput} query={search.query} onQuery={search.onQuery} count={matches.length} at={matchAt} onStep={search.step} onLeave={() => view.current?.focus()} />}
      </div>
      {tab === 'cleanup' ? (
        <CleanupView cleanup={found} words={words} doc={doc} map={map} duration={duration} minKeepSec={minKeepSec} onChange={onChange} onPlay={onPlayFrom ?? onSeek} onSay={say} sourceOf={sourceOf} />
      ) : empty ? note : (
        <TranscriptView handle={view} words={words} turns={turns} map={map} uid={uid} nameOf={nameOf} active={active} selection={selection} onSelect={setSelection}
          matches={matches} current={matches[matchAt] ?? null} onSeek={onSeek} onRemove={remove} onRestore={restore} onCopy={copy} onFind={find} />
      )}
      <div className="flex min-h-[52px] items-center gap-2 border-t border-[#E3E5E8] bg-white px-3 py-2">
        <p role="status" aria-live="polite" data-testid="transcript-status" className="min-w-0 flex-1 text-[12px] leading-snug text-[#4A4E55]">
          {notice || (tab === 'transcript' && range && counts ? `${plural(range.to - range.from + 1)} · ${spoken(seconds)}` : tab === 'transcript' && !empty ? 'Select words, then press Delete to remove them.' : '')}
        </p>
        {tab === 'transcript' && range && counts && (
          <>
            {counts.removed + counts.partial > 0 && <button type="button" className={`${BTN_SECONDARY} !px-3 !py-1.5 !text-[13px]`} onClick={restore}>Restore <kbd className={KBD}>R</kbd></button>}
            {counts.kept + counts.partial > 0 && <button type="button" className={`${BTN_PRIMARY_SM} !px-3 !text-[13px]`} onClick={remove}>Remove <kbd className={KBD}>Del</kbd></button>}
          </>
        )}
      </div>
    </div>
  );
}
