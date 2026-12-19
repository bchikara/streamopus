'use client';

import { useCallback, useImperativeHandle, useMemo, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type Ref } from 'react';
import type { TextWord, WordMap } from '@/lib/edit/text';
import { turnOf, type Turn, type WordRange } from '@/lib/edit/textSearch';
import { sentenceStep } from '@/lib/edit/textMove';
import { FOCUS } from '@/components/tape/ui';
import type { PeerHint } from '@/lib/edit/collabView';
import { TurnRow } from './TurnRow';
import { useVirtualRows } from './useVirtualRows';
import { useWordPointer, wordUnder, type WordSelection } from './useWordPointer';
import { useTurnDrag } from './useTurnDrag';
import { useFollowPlayhead, useWordScroll, wordId } from './useWordScroll';
import { handleWordKey } from './wordKeys';

/**
 * The transcript as an editing surface. Click a word to jump there; drag or
 * Shift+arrows to select; Delete removes, R restores; double click or F2
 * corrects a word's spelling (never a cut). The word being said is
 * marked and kept in view while it plays, the way Descript and Riverside
 * follow the playhead, but never against the reader (useWordScroll.ts).
 * Drag selected words, or Cut and Paste them, to change where they play
 * (textMove.ts), or a whole paragraph by the grip beside it (turnMove.ts); Cmd+arrows go by sentence, Cmd+Up/Down by paragraph.
 * One focus stop for the whole text (aria-activedescendant names the word),
 * so Tab does not walk through twenty thousand words. Only the turns near
 * the viewport are in the page (useVirtualRows.ts).
 */

export type { WordSelection };
export interface TranscriptViewHandle { scrollToWord: (i: number) => void; focus: () => void }

interface Props {
  words: ReadonlyArray<TextWord>;
  turns: ReadonlyArray<Turn>;
  map: WordMap;
  uid: string;
  nameOf: (speaker: string | undefined) => string | null;
  active: number;
  selection: WordSelection | null;
  onSelect: (s: WordSelection | null) => void;
  matches: ReadonlyArray<WordRange>;
  current: WordRange | null;
  onSeek: (sourceSec: number) => void;
  onRemove: () => void;
  onRestore: () => void;
  onCopy: () => void;
  onFind: () => void;
  onCut: () => void;
  onPaste: () => void;
  /** The selected words go to play before word `target` (word count: after the last). */
  onMove: (target: number) => void;
  onNudge: (dir: -1 | 1) => void;
  /** Paragraph `row` dragged by its grip and dropped before paragraph `before` (the count: after the last). */
  onMoveTurn: (row: number, before: number) => void;
  jumps: ReadonlyMap<number, number>;
  handle: Ref<TranscriptViewHandle>;
  /** Fillers shown in the text (useFillers.ts), or null. */
  fillers: Int32Array | null;
  /** Retake highlights per word (lib/edit/retakes.ts retakeMarks), or null. */
  retakes?: Uint8Array | null;
  /** Cuts the filler starting at word `i`. */
  onRemoveFiller: (i: number) => void;
  /** Double click or F2 on a word: fix its spelling (TextFixes.tsx); absent when words cannot be corrected. */
  onCorrectWord?: (i: number) => void;
  /** A click on a speaker's name: rename the speaker of word `i`; absent when speakers cannot be renamed. */
  onSpeaker?: (i: number) => void;
  /** Where the other people in the edit are (collab-coediting phase 2). */
  peerHints?: ReadonlyArray<PeerHint>;
}

/** The speaker and filler buttons inside the rows: a click lands here by its data attribute. */
function rowButton(e: MouseEvent<HTMLDivElement>, p: Pick<Props, 'onRemoveFiller' | 'onSpeaker'>): boolean {
  const el = (e.target as HTMLElement).closest('[data-filler-x],[data-speaker-at]');
  if (!(el instanceof HTMLElement)) return false;
  if (el.dataset.fillerX !== undefined) p.onRemoveFiller(Number(el.dataset.fillerX));
  else if (el.dataset.speakerAt !== undefined) p.onSpeaker?.(Number(el.dataset.speakerAt));
  return true;
}

const NO_MATCHES: WordRange[] = [];
const NO_HINTS: PeerHint[] = [];
const hintsIn = (hints: ReadonlyArray<PeerHint> | undefined, a: number, b: number) => (hints?.some((h) => h.word >= a && h.word <= b) ? hints.filter((h) => h.word >= a && h.word <= b) : NO_HINTS);

/** Matches touching words a..b (matches are in order). */
function matchesIn(matches: ReadonlyArray<WordRange>, a: number, b: number): ReadonlyArray<WordRange> {
  if (matches.length === 0) return NO_MATCHES;
  let lo = 0;
  let hi = matches.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (matches[mid].to < a) lo = mid + 1; else hi = mid; }
  let end = lo;
  while (end < matches.length && matches[end].from <= b) end++;
  return end > lo ? matches.slice(lo, end) : NO_MATCHES;
}

/** How tall a turn is likely to be before it has been drawn: its characters over what fits on a line. */
function useEstimate(turns: ReadonlyArray<Turn>, words: ReadonlyArray<TextWord>) {
  const chars = useMemo(() => turns.map((t) => { let n = 0; for (let i = t.from; i <= t.to; i++) n += words[i].text.length + 1; return n; }), [turns, words]);
  return useCallback((i: number, width: number) => 36 + Math.ceil(chars[i] / Math.max(16, Math.floor((width - 32) / 7.3))) * 26.25, [chars]);
}

export function TranscriptView(p: Props) {
  const { words, turns, map, uid, active, selection, onSelect, onSeek } = p;
  const rows = useVirtualRows(turns.length, useEstimate(turns, words));
  const scroller = rows.scroller;
  const { visible, scrollToWord } = useWordScroll(uid, scroller, rows.top, turns);
  const follow = useFollowPlayhead(active, () => pointer.dragging(), visible, scrollToWord);
  const [drop, setDrop] = useState(-1);
  const pointer = useWordPointer({ scroller, words, map, selection, onSelect, onSeek, onScrollbar: follow.userScrolled, onMove: p.onMove, onDropAt: setDrop });
  const [line, setLine] = useState(-1);
  const turnDrag = useTurnDrag({ scroller, turnAt: (r) => turns[r], onSelect, onMove: p.onMoveTurn, onLine: setLine });
  const handlers = {
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => { if (!turnDrag.down(e)) pointer.handlers.onPointerDown(e); },
    onPointerMove: (e: PointerEvent<HTMLDivElement>) => { if (!turnDrag.move(e)) pointer.handlers.onPointerMove(e); },
    onPointerUp: (e: PointerEvent<HTMLDivElement>) => { if (!turnDrag.up()) pointer.handlers.onPointerUp(e); },
    onPointerCancel: () => { turnDrag.cancel(); pointer.handlers.onPointerCancel(); },
  };
  const cursor = selection ? selection.focus : -1;
  const { userScrolled } = follow;
  // Going somewhere on purpose (a search match, the keyboard) counts as the reader's own scrolling: the playhead does not pull the view back.
  const goTo = useCallback((i: number) => { userScrolled(); if (visible(i) !== true) scrollToWord(i); }, [userScrolled, visible, scrollToWord]);
  useImperativeHandle(p.handle, () => ({ scrollToWord: goTo, focus: () => scroller.current?.focus() }), [goTo, scroller]);

  const moveTo = (i: number, extend: boolean) => {
    const to = Math.max(0, Math.min(words.length - 1, i));
    onSelect({ anchor: extend && selection ? selection.anchor : to, focus: to });
    goTo(to);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' && turnDrag.dragging()) { turnDrag.cancel(); e.preventDefault(); e.stopPropagation(); return; }
    if (e.key === 'Escape' && pointer.dragging()) { pointer.cancel(); e.preventDefault(); e.stopPropagation(); return; }
    if (e.key === 'PageDown' || e.key === 'PageUp') follow.userScrolled();
    if (e.key === 'F2' && p.onCorrectWord && cursor >= 0) { p.onCorrectWord(cursor); e.preventDefault(); return; }
    const fallback = Math.max(0, active);
    const used = handleWordKey(e, {
      uid, count: words.length, cursor, fallback, turn: turns[Math.max(0, turnOf(turns, cursor >= 0 ? cursor : fallback))] ?? { from: 0, to: 0 }, hasSelection: selection !== null,
      moveTo, selectAll: () => onSelect({ anchor: 0, focus: words.length - 1 }), clear: () => onSelect(null), seek: (i) => onSeek(words[i].start),
      remove: p.onRemove, restore: p.onRestore, copy: p.onCopy, find: p.onFind,
      cut: p.onCut, paste: p.onPaste, nudge: p.onNudge, sentence: (i, dir) => sentenceStep(words, i, dir),
    });
    if (used) { e.preventDefault(); e.stopPropagation(); }
  };

  const selFrom = selection ? Math.min(selection.anchor, selection.focus) : -1;
  const selTo = selection ? Math.max(selection.anchor, selection.focus) : -1;
  const out = [];
  for (let r = rows.first; r <= rows.last && r < turns.length; r++) {
    const t = turns[r];
    const has = selFrom <= t.to && selTo >= t.from;
    out.push(<TurnRow key={r} row={r} turn={t} top={rows.top(r)} words={words} state={map.state} uid={uid} name={p.nameOf(t.speaker)}
      active={active >= t.from && active <= t.to ? active : -1} selFrom={has ? Math.max(selFrom, t.from) : -1} selTo={has ? Math.min(selTo, t.to) : -1}
      cursor={cursor >= t.from && cursor <= t.to ? cursor : -1} matches={matchesIn(p.matches, t.from, t.to)}
      current={p.current && p.current.from <= t.to && p.current.to >= t.from ? p.current : null} measure={rows.measure}
      drop={drop >= t.from && drop <= t.to + 1 ? drop : -1} jumps={p.jumps} fillers={p.fillers} retakes={p.retakes ?? null} renamable={Boolean(p.onSpeaker)} hints={hintsIn(p.peerHints, t.from, t.to)} />);
  }
  return (
    <div className="relative min-h-0 flex-1">
      <div ref={scroller} role="group" tabIndex={0} aria-label="Transcript" aria-roledescription="transcript editor" aria-describedby={`${uid}-keys`}
        aria-activedescendant={cursor >= 0 ? wordId(uid, cursor) : undefined} data-testid="transcript-words"
        onScroll={() => { rows.onScroll(); follow.onScrolled(); }} onWheel={follow.userScrolled} onTouchMove={follow.userScrolled} onKeyDown={onKeyDown} {...handlers}
        onClick={(e) => { if (rowButton(e, p)) e.stopPropagation(); }}
        onDoubleClick={(e) => { const i = wordUnder(e.clientX, e.clientY); if (i >= 0 && p.onCorrectWord) { onSelect({ anchor: i, focus: i }); p.onCorrectWord(i); } }}
        className={`group absolute inset-0 select-none overflow-y-auto overscroll-contain ${FOCUS} focus-visible:-outline-offset-2`}>
        <div className="relative" style={{ height: rows.total + 12 }}>
          {out}
          {/* Where a dragged paragraph lands: a black line between paragraphs. */}
          {line >= 0 && <div data-testid="transcript-turn-drop" aria-hidden className="pointer-events-none absolute left-3 right-3 h-[3px] rounded-full bg-black" style={{ top: (line < turns.length ? rows.top(line) : rows.total) - 2 }} />}
        </div>
      </div>
      <p id={`${uid}-keys`} className="sr-only">Arrow keys move by word, with Command or Control by sentence. Hold Shift to select. Delete removes the selected words, R restores them, Enter jumps there, F2 or a double click corrects a word's spelling without cutting it. Cut and paste, or drag the selection, to move words; Alt+Shift+Up or Down moves them by a sentence, or a whole selected paragraph past the paragraph before or after it. Drag the grip beside a paragraph to move all of it.</p>
      {follow.away && (
        <button type="button" onClick={follow.back} className={`absolute bottom-3 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full border-[1.5px] border-black bg-white px-3 py-1.5 text-[12px] font-medium shadow-[0_2px_0_0_#000] hover:bg-[#F6F7F8] ${FOCUS}`}>Back to the playhead</button>
      )}
    </div>
  );
}
