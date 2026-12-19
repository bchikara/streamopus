'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { EditDoc } from '@/lib/edit/doc';
import { spoken } from '@/lib/edit/doc';
import { countStates, mapWords, type TextOptions, type TextWord } from '@/lib/edit/text';
import { toTurns, wordAtTime, type WordRange } from '@/lib/edit/textSearch';
import { playJumps, wordRanges, type EditedRange } from '@/lib/edit/textMove';
import { BTN_PRIMARY_SM, BTN_SECONDARY, CHECKBOX, KBD, SEGMENT, SEGMENTED } from '@/components/tape/ui';
import { CleanupView } from './CleanupView';
import { FindBar } from './FindBar';
import { RemoveReview } from './RemoveReview';
import type { PeerHint } from '@/lib/edit/collabView';
import { TranscriptView, type TranscriptViewHandle, type WordSelection } from './TranscriptView';
import { useCleanup, type CleanupFetcher } from './useCleanup';
import { useFind, useFindRequest, type CorrectWords } from './useFind';
import { useMoveWords } from './useMoveWords';
import { plural, useWordActions } from './usePanelActions';
import { FixBars, useTextFixes } from './TextFixes';
import type { SpeakerTools } from './fixHistory';
import { useFillerLookup, useRemoveFiller, useShowFillers } from './useFillers';
import { RetakesView } from './RetakesView';
import { useRetakes, type RetakesFetcher } from './useRetakes';
import { retakeMarks } from '@/lib/edit/retakes';

/**
 * Edit by reading. The take's transcript, by speaker turn; deleting words
 * cuts their time out of the edit (lib/edit/text.ts decides where the cut
 * edges go so no word is clipped), removed words stay struck through and can
 * be restored, find and replace fixes words or cuts every match, selected
 * words can be dragged or cut and pasted to change where they play
 * (lib/edit/textMove.ts), and "Clean up" offers filler words, retakes,
 * silences and long still pauses for review, across every source of the edit.
 *
 * The pattern is Descript's and Riverside's text editing: the text IS the
 * timeline, a cut is never hidden, and nothing asks for confirmation because
 * everything can be brought back (struck-through text here, undo in the
 * editor). Always shown in the order things were said, whatever order the
 * clips play in; where the play order leaves it, a small "plays at" tag says
 * so (a moved sentence is never hidden either).
 *
 * Self-contained: no fetching, no player. Everything comes in as props, and
 * every change goes out through `onChange(nextDoc, label)` as one undo step.
 * Word spelling fixes go out through `onCorrect` (the take's transcript, not
 * the edit), with Correct (double click, F2) for one word or all that say
 * the same; renaming and merging speakers through `speakerTools`; both keep
 * their own undo (TextFixes.tsx), since they change the take, not the edit.
 * `speakers` maps a word's speaker to the name to show. "Show fillers" marks
 * Clean up's filler words in the text with a one-click cut (useFillers.ts).
 * Other languages: turns, search and silences work for any language; the
 * filler list is English only (backend utils/cleanupDetect.ts).
 */

export interface TranscriptPanelProps {
  /** The take's words in the order they were said, SOURCE seconds. */
  words: ReadonlyArray<TextWord>;
  doc: EditDoc;
  /** Where the other people in the edit are, as words (collab-coediting phase 2). */
  peerHints?: ReadonlyArray<PeerHint>;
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
  /** Saves word spelling fixes (Replace). Without it, find offers Remove all only. */
  onCorrect?: CorrectWords;
  /** The selected words play in exactly one stretch of the edit (EDITED seconds), or null: the timeline shows the same selection. */
  onPickRange?: (range: EditedRange | null) => void;
  /** Words picked on the timeline (a range there), to select here. */
  picked?: WordRange | null;
  /** Filler words as [first word, word count] (sent with the transcript); without it there is no Show fillers. */
  fillers?: ReadonlyArray<readonly [number, number]>;
  /** Renaming and merging speakers; without it speaker names are plain text. */
  speakerTools?: SpeakerTools;
  /** Find retakes and Tighten (useRetakes.ts); without it the Retakes tab is not shown. */
  retakes?: RetakesFetcher;
}

type Tab = 'transcript' | 'cleanup' | 'retakes';
interface NoticeAction { label: string; run: () => void }
interface Notice { text: string; action?: NoticeAction }
type SayFn = (text: string, act?: (() => void) | NoticeAction) => void;

/** One line of news under the text, with at most one way back (Undo, or Redo after an undo). */
function useNotice(): [Notice | null, SayFn] {
  const [notice, setNotice] = useState<Notice | null>(null);
  useEffect(() => { if (!notice) return; const t = window.setTimeout(() => setNotice(null), notice.action ? 8000 : 3200); return () => window.clearTimeout(t); }, [notice]);
  return [notice, useCallback((text, act) => setNotice({ text, action: typeof act === 'function' ? { label: 'Undo', run: act } : act }), [])];
}

/** Keeps the timeline's selection the same as the text's: words picked here select their stretch there, and a range picked there selects its words here. */
function useTimelineSync(words: ReadonlyArray<TextWord>, doc: EditDoc, selection: WordSelection | null, setSelection: (s: WordSelection) => void, picked: WordRange | null | undefined, onPickRange?: (r: EditedRange | null) => void) {
  const fromTimeline = useRef<WordSelection | null>(null);
  useEffect(() => {
    if (!picked) return;
    const s = { anchor: picked.from, focus: picked.to };
    fromTimeline.current = s;
    setSelection(s);
  }, [picked, setSelection]);
  const places = useMemo(() => (selection && words.length ? wordRanges(doc, words, selection.anchor, selection.focus) : []), [selection, doc, words]);
  useEffect(() => {
    if (!onPickRange || (selection && selection === fromTimeline.current)) return;
    // A single word clicked is a place to jump to, not a range to work on.
    onPickRange(selection && selection.anchor !== selection.focus && places.length === 1 ? places[0] : null);
  }, [selection, places, onPickRange]);
  return places.length;
}

/** Retake highlights for the text: the words accepting would remove and the attempt kept, for every group not set aside. */
function useRetakeMarks(r: ReturnType<typeof useRetakes>, count: number, map: ReturnType<typeof mapWords>): Uint8Array | null {
  const { found, dismissed, keeperOf } = r;
  return useMemo(() => {
    if (!found) return null;
    const chosen = found.retakes.filter((g) => !dismissed.has(g.id)).map((g) => ({ group: g, keeper: keeperOf(g) }));
    return retakeMarks(count, map, chosen);
  }, [found, dismissed, keeperOf, count, map]);
}

export function TranscriptPanel(props: TranscriptPanelProps) {
  const { words, doc, onChange, currentSourceTime, onSeek, speakers, duration, cleanup, onPlayFrom, minKeepSec, emptyNote, sourceOf } = props;
  const uid = useId();
  const [tab, setTab] = useState<Tab>('transcript');
  const [selection, setSelection] = useState<WordSelection | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [notice, say] = useNotice();
  const view = useRef<TranscriptViewHandle | null>(null);
  const searchInput = useRef<HTMLInputElement | null>(null);
  const found = useCleanup(cleanup);
  const retakes = useRetakes(props.retakes);

  const map = useMemo(() => mapWords(words, doc), [words, doc]);
  const jumps = useMemo(() => playJumps(words, doc, map), [words, doc, map]);
  const turns = useMemo(() => toTurns(words), [words]);
  const opts: TextOptions = useMemo(() => ({ duration, minKeepSec }), [duration, minKeepSec]);
  const active = wordAtTime(words, currentSourceTime);
  const nameOf = useCallback((speaker: string | undefined) => (speaker ? speakers?.[speaker] ?? speaker : null), [speakers]);

  const range = selection && words.length ? { from: Math.min(selection.anchor, selection.focus), to: Math.min(words.length - 1, Math.max(selection.anchor, selection.focus)) } : null;
  const counts = range ? countStates(map, range.from, range.to) : null;
  const places = useTimelineSync(words, doc, selection, setSelection, props.picked, props.onPickRange);

  const find = useFind({ words, doc, opts, view, select: setSelection, from: Math.max(0, range?.from ?? active), onChange, onCorrect: props.onCorrect, say });
  const { remove, restore, copy } = useWordActions({ words, doc, map, opts, range, counts, onChange, say });
  const moves = useMoveWords({ words, turns, doc, opts, range, fallback: active, onChange, say });
  const fixes = useTextFixes({ words, onCorrect: props.onCorrect, speakers: props.speakerTools, say });
  const [showFillers, setShowFillers] = useShowFillers();
  const fillers = useFillerLookup(words.length, props.fillers, showFillers);
  const removeFiller = useRemoveFiller({ words, doc, map, opts, fillers, onChange, say });
  const retakeWords = useRetakeMarks(retakes, words.length, map);
  const showWords = useCallback((from: number, to: number) => { setTab('transcript'); setSelection({ anchor: from, focus: to }); }, []);
  const focusFind = useCallback(() => { setTab('transcript'); searchInput.current?.focus(); searchInput.current?.select(); }, []);
  useFindRequest(focusFind);
  useEffect(() => setReviewing(false), [find.query, find.options]);

  const empty = words.length === 0;
  const note = <p className="min-h-0 flex-1 p-4 text-[14px] leading-relaxed text-[#4A4E55]">{emptyNote ?? 'Nobody says anything in this take, so there is no text to edit.'}</p>;
  if (empty && !cleanup) return note;
  const seconds = range ? Math.max(0, words[range.to].end - words[range.from].start) : 0;
  const where = places > 1 ? ` · plays in ${places} places` : '';
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="transcript-panel">
      <div className="space-y-2 border-b border-[#E3E5E8] bg-white p-2.5">
        {cleanup && (
          <div className={SEGMENTED} role="group" aria-label="Transcript or clean up">
            <button type="button" aria-pressed={tab === 'transcript'} onClick={() => setTab('transcript')} className={`${SEGMENT} flex-1 !px-3 !text-[13px]`}>Transcript</button>
            <button type="button" aria-pressed={tab === 'cleanup'} onClick={() => setTab('cleanup')} className={`${SEGMENT} flex-1 !px-3 !text-[13px]`}>Clean up</button>
            {props.retakes && <button type="button" aria-pressed={tab === 'retakes'} onClick={() => setTab('retakes')} className={`${SEGMENT} flex-1 !px-3 !text-[13px]`}>Retakes</button>}
          </div>
        )}
        {tab === 'transcript' && !empty && <FindBar find={find} input={searchInput} onLeave={() => view.current?.focus()} onReview={() => setReviewing(true)} />}
        {tab === 'transcript' && !empty && props.fillers && props.fillers.length > 0 && (
          <label className="flex w-fit cursor-pointer items-center gap-2 text-[13px] text-[#4A4E55]">
            <input type="checkbox" data-testid="show-fillers" checked={showFillers} onChange={(e) => setShowFillers(e.target.checked)} className={CHECKBOX} />
            Show fillers ({props.fillers.length})
          </label>
        )}
      </div>
      {tab === 'retakes' ? (
        <RetakesView retakes={retakes} words={words} doc={doc} map={map} opts={opts} onChange={onChange} onPlay={onPlayFrom ?? onSeek} onSay={say} onShow={showWords} nameOf={nameOf} sourceOf={sourceOf} />
      ) : tab === 'cleanup' ? (
        <CleanupView cleanup={found} words={words} doc={doc} map={map} duration={duration} minKeepSec={minKeepSec} onChange={onChange} onPlay={onPlayFrom ?? onSeek} onSay={say} sourceOf={sourceOf} />
      ) : empty ? note : reviewing && find.matches.length > 0 ? (
        <RemoveReview query={find.query} matches={find.matches} words={words} map={map} onPlay={onPlayFrom ?? onSeek} onRemove={find.removeChosen} onClose={() => setReviewing(false)} />
      ) : (
        <TranscriptView handle={view} words={words} turns={turns} map={map} uid={uid} nameOf={nameOf} active={active} selection={selection} onSelect={setSelection}
          matches={find.matches} current={find.matches[find.current] ?? null} onSeek={onSeek} onRemove={remove} onRestore={restore} onCopy={copy} onFind={focusFind}
          onCut={moves.cut} onPaste={moves.paste} onMove={moves.move} onNudge={moves.nudge} onMoveTurn={moves.moveParagraph} jumps={jumps}
          fillers={fillers?.starts ?? null} retakes={retakeWords} onRemoveFiller={removeFiller} onCorrectWord={props.onCorrect ? fixes.correct : undefined} onSpeaker={props.speakerTools ? fixes.editSpeaker : undefined} peerHints={props.peerHints} />
      )}
      {tab === 'transcript' && <FixBars fixes={fixes} words={words} speakers={props.speakerTools} />}
      <div className="flex min-h-[52px] items-center gap-2 border-t border-[#E3E5E8] bg-white px-3 py-2">
        <p role="status" aria-live="polite" data-testid="transcript-status" className="min-w-0 flex-1 text-[12px] leading-snug text-[#4A4E55]">
          {notice?.text || (tab === 'transcript' && range && counts ? `${plural(range.to - range.from + 1)} · ${spoken(seconds)}${where}` : tab === 'transcript' && !empty ? 'Select words, then press Delete to remove them or drag them to move them.' : '')}
        </p>
        {notice?.action && <button type="button" data-testid="transcript-undo" className={`${BTN_SECONDARY} !px-3 !py-1.5 !text-[13px]`} onClick={() => { notice.action?.run(); say(`${notice.action?.label === 'Redo' ? 'Redoing' : 'Undoing'}…`); }}>{notice.action.label}</button>}
        {!notice?.action && tab === 'transcript' && range && counts && (
          <>
            {props.onCorrect && range.from === range.to && <button type="button" data-testid="transcript-correct" className={`${BTN_SECONDARY} !px-3 !py-1.5 !text-[13px]`} onClick={() => fixes.correct(range.from)}>Correct <kbd className={KBD}>F2</kbd></button>}
            {counts.removed + counts.partial > 0 && <button type="button" className={`${BTN_SECONDARY} !px-3 !py-1.5 !text-[13px]`} onClick={restore}>Restore <kbd className={KBD}>R</kbd></button>}
            {counts.kept + counts.partial > 0 && <button type="button" className={`${BTN_PRIMARY_SM} !px-3 !text-[13px]`} onClick={remove}>Remove <kbd className={KBD}>Del</kbd></button>}
          </>
        )}
      </div>
    </div>
  );
}
