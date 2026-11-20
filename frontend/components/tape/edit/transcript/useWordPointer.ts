'use client';

import { useCallback, useEffect, useRef, type PointerEvent, type RefObject } from 'react';
import { removedRun, REMOVED, type TextWord, type WordMap } from '@/lib/edit/text';
import { expandToSentence } from '@/lib/edit/textSearch';

/**
 * Selecting words with the pointer: click jumps there (and picks the word),
 * drag selects a range, Shift+click extends, double click takes the
 * sentence, and a click on struck-through words picks the whole cut so it
 * can be restored. Dragging past the top or bottom edge scrolls.
 */

export interface WordSelection { anchor: number; focus: number }

const EDGE_PX = 28;

export const wordUnder = (x: number, y: number): number => {
  const el = document.elementFromPoint(x, y)?.closest('[data-w]');
  return el instanceof HTMLElement ? Number(el.dataset.w) : -1;
};

interface Args {
  scroller: RefObject<HTMLDivElement | null>;
  words: ReadonlyArray<TextWord>;
  map: WordMap;
  selection: WordSelection | null;
  onSelect: (s: WordSelection | null) => void;
  onSeek: (sourceSec: number) => void;
  /** The pointer went down on the scroller itself (its scrollbar). */
  onScrollbar: () => void;
}

export function useWordPointer({ scroller, words, map, selection, onSelect, onSeek, onScrollbar }: Args) {
  const drag = useRef<{ anchor: number; moved: boolean; y: number; timer: number } | null>(null);
  const stop = useCallback(() => { if (drag.current) window.clearInterval(drag.current.timer); drag.current = null; }, []);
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
    const anchor = extend ? selection.anchor : i;
    onSelect({ anchor, focus: i });
    e.currentTarget.setPointerCapture(e.pointerId);
    const timer = window.setInterval(() => {
      const d = drag.current;
      const box = scroller.current;
      if (!d || !box) return;
      const r = box.getBoundingClientRect();
      const step = d.y < r.top + EDGE_PX ? -14 : d.y > r.bottom - EDGE_PX ? 14 : 0;
      if (step) box.scrollTop += step;
    }, 30);
    drag.current = { anchor, moved: extend, y: e.clientY, timer };
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    d.y = e.clientY;
    const i = wordUnder(e.clientX, e.clientY);
    if (i < 0 || (i === d.anchor && !d.moved)) return;
    d.moved = true;
    if (selection?.focus !== i || selection.anchor !== d.anchor) onSelect({ anchor: d.anchor, focus: i });
  };

  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    stop();
    if (!d || d.moved) return;
    const run = removedRun(map, d.anchor);
    if (run && map.state[d.anchor] === REMOVED) onSelect({ anchor: run.from, focus: run.to });
    else if (e.detail >= 2) { const s = expandToSentence(words, d.anchor, d.anchor); onSelect({ anchor: s.from, focus: s.to }); }
    if (e.detail < 2) onSeek(words[d.anchor].start);
  };

  return { dragging, handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: stop } };
}
