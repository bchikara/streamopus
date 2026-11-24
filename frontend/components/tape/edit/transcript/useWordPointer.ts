'use client';

import { useCallback, useEffect, useRef, type PointerEvent, type RefObject } from 'react';
import { removedRun, REMOVED, type TextWord, type WordMap } from '@/lib/edit/text';
import { expandToSentence } from '@/lib/edit/textSearch';

/**
 * Selecting words with the pointer: click jumps there (and picks the word),
 * drag selects a range, Shift+click extends, triple click takes the
 * sentence (double click corrects the word: TranscriptView.tsx), and a click on struck-through words picks the whole cut so it
 * can be restored. Dragging past the top or bottom edge scrolls.
 *
 * Dragging words that are already selected moves them (Descript: drag script
 * text to rearrange): a caret shows where they will play, on the side of the
 * word under the pointer nearest to it; letting go there moves their clips
 * (lib/edit/textMove.ts). Escape or letting go on the selection itself does
 * nothing.
 */

export interface WordSelection { anchor: number; focus: number }

const EDGE_PX = 28;

export const wordUnder = (x: number, y: number): number => {
  const el = document.elementFromPoint(x, y)?.closest('[data-w]');
  return el instanceof HTMLElement ? Number(el.dataset.w) : -1;
};

/** Where a move would land: before the word under the pointer, or after it when the pointer is on its right half (word count: after the last word). -1 over no word. */
function dropUnder(x: number, y: number, count: number): number {
  const el = document.elementFromPoint(x, y)?.closest('[data-w]');
  if (!(el instanceof HTMLElement)) return -1;
  const i = Number(el.dataset.w);
  const r = el.getBoundingClientRect();
  return Math.min(count, x > r.left + r.width / 2 ? i + 1 : i);
}
/** Pixels the pointer must travel before a press on the selection becomes a move. */
const MOVE_PX = 5;

interface Args {
  scroller: RefObject<HTMLDivElement | null>;
  words: ReadonlyArray<TextWord>;
  map: WordMap;
  selection: WordSelection | null;
  onSelect: (s: WordSelection | null) => void;
  onSeek: (sourceSec: number) => void;
  /** The pointer went down on the scroller itself (its scrollbar). */
  onScrollbar: () => void;
  /** Selected words dragged and let go before word `target` (word count: after the last word). */
  onMove: (target: number) => void;
  /** Where a move would land while dragging; -1 when nowhere. */
  onDropAt: (target: number) => void;
}

interface Drag { anchor: number; moved: boolean; y: number; timer: number; move?: { x0: number; y0: number; on: boolean; target: number } }

export function useWordPointer({ scroller, words, map, selection, onSelect, onSeek, onScrollbar, onMove, onDropAt }: Args) {
  const drag = useRef<Drag | null>(null);
  const stop = useCallback(() => {
    if (drag.current) { window.clearInterval(drag.current.timer); if (drag.current.move?.on) onDropAt(-1); }
    drag.current = null;
  }, [onDropAt]);
  useEffect(() => stop, [stop]);
  const dragging = useCallback(() => drag.current !== null, []);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if (e.target === scroller.current) { onScrollbar(); return; }
    const i = wordUnder(e.clientX, e.clientY);
    if (i < 0) return;
    e.preventDefault();
    scroller.current?.focus({ preventScroll: true });
    const extend = e.shiftKey && selection !== null;
    const lo = selection ? Math.min(selection.anchor, selection.focus) : -1;
    const hi = selection ? Math.max(selection.anchor, selection.focus) : -1;
    // A press on a selection of two or more words may become a move: nothing changes until the pointer travels.
    // (One picked word is what a click leaves, and dragging from it selects, as before; Cut and Paste move one word.)
    const onSelection = !extend && !e.metaKey && !e.ctrlKey && selection !== null && hi > lo && i >= lo && i <= hi;
    const anchor = extend ? selection.anchor : i;
    if (!onSelection) onSelect({ anchor, focus: i });
    e.currentTarget.setPointerCapture(e.pointerId);
    const timer = window.setInterval(() => {
      const d = drag.current;
      const box = scroller.current;
      if (!d || !box) return;
      const r = box.getBoundingClientRect();
      const step = d.y < r.top + EDGE_PX ? -14 : d.y > r.bottom - EDGE_PX ? 14 : 0;
      if (step) box.scrollTop += step;
    }, 30);
    drag.current = { anchor, moved: extend, y: e.clientY, timer, ...(onSelection ? { move: { x0: e.clientX, y0: e.clientY, on: false, target: -1 } } : {}) };
  };

  const moving = (d: Drag, e: PointerEvent<HTMLDivElement>) => {
    const m = d.move;
    if (!m || !selection) return;
    if (!m.on && Math.hypot(e.clientX - m.x0, e.clientY - m.y0) < MOVE_PX) return;
    m.on = true;
    const lo = Math.min(selection.anchor, selection.focus);
    const hi = Math.max(selection.anchor, selection.focus);
    const at = dropUnder(e.clientX, e.clientY, words.length);
    const target = at > lo && at <= hi ? -1 : at;
    if (target !== m.target) { m.target = target; onDropAt(target); }
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    d.y = e.clientY;
    if (d.move) { moving(d, e); return; }
    const i = wordUnder(e.clientX, e.clientY);
    if (i < 0 || (i === d.anchor && !d.moved)) return;
    d.moved = true;
    if (selection?.focus !== i || selection.anchor !== d.anchor) onSelect({ anchor: d.anchor, focus: i });
  };

  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    stop();
    if (d?.move?.on) { if (d.move.target >= 0) onMove(d.move.target); return; }
    // A plain click on the selection: the same as a click anywhere (picks that word, jumps there).
    if (d?.move && e.detail < 2) onSelect({ anchor: d.anchor, focus: d.anchor });
    if (!d || d.moved) return;
    const run = removedRun(map, d.anchor);
    if (run && map.state[d.anchor] === REMOVED) onSelect({ anchor: run.from, focus: run.to });
    else if (e.detail >= 3) { const s = expandToSentence(words, d.anchor, d.anchor); onSelect({ anchor: s.from, focus: s.to }); }
    if (e.detail < 2) onSeek(words[d.anchor].start);
  };

  return { dragging, cancel: stop, handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: stop } };
}
