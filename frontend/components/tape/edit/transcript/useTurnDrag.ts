'use client';

import { useCallback, useEffect, useRef, type PointerEvent, type RefObject } from 'react';
import { sameSpot } from '@/lib/edit/turnMove';

/**
 * Dragging a paragraph by its grip (TurnRow.tsx, lib/edit/turnMove.ts). A press on the grip selects
 * the whole paragraph; once the pointer travels a few pixels a line shows between the paragraphs where
 * it will land (before the paragraph under the pointer, or after it on its lower half), and letting go
 * there moves it. Escape, or letting go where it already is, does nothing. Near the top or bottom edge
 * the transcript scrolls. Pattern: Notion's and Descript's block handles.
 */

const MOVE_PX = 5;
const EDGE_PX = 28;

interface Drag { row: number; x0: number; y0: number; x: number; y: number; on: boolean; target: number; timer: number }

/** The paragraph boundary under the pointer: before row r, or r + 1 on its lower half; -1 over none. */
function boundaryUnder(x: number, y: number): number {
  const el = document.elementFromPoint(x, y)?.closest('[data-row]');
  if (!(el instanceof HTMLElement)) return -1;
  const r = el.getBoundingClientRect();
  const row = Number(el.dataset.row);
  return y > r.top + r.height / 2 ? row + 1 : row;
}

interface Args {
  scroller: RefObject<HTMLDivElement | null>;
  /** First and last word of each paragraph. */
  turnAt: (row: number) => { from: number; to: number } | undefined;
  onSelect: (s: { anchor: number; focus: number }) => void;
  onMove: (row: number, before: number) => void;
  /** Where the line shows while dragging (a boundary index), -1 for none. */
  onLine: (before: number) => void;
}

export function useTurnDrag({ scroller, turnAt, onSelect, onMove, onLine }: Args) {
  const drag = useRef<Drag | null>(null);
  const stop = useCallback(() => {
    if (drag.current) { window.clearInterval(drag.current.timer); if (drag.current.on) onLine(-1); }
    drag.current = null;
  }, [onLine]);
  useEffect(() => stop, [stop]);

  /** Where the line goes for the pointer's spot; rerun as the edge scroll moves rows under a still pointer. */
  const aim = (d: Drag) => {
    const at = boundaryUnder(d.x, d.y);
    const target = at < 0 || sameSpot(d.row, at) ? -1 : at;
    if (target !== d.target) { d.target = target; onLine(target); }
  };

  /** True when the press was on a grip (and is now this hook's). */
  const down = (e: PointerEvent<HTMLDivElement>): boolean => {
    const grip = (e.target as HTMLElement).closest('[data-turn-grab]');
    if (!(grip instanceof HTMLElement) || e.button !== 0) return false;
    const row = Number(grip.dataset.turnGrab);
    const t = turnAt(row);
    if (!t) return false;
    e.preventDefault();
    scroller.current?.focus({ preventScroll: true });
    onSelect({ anchor: t.from, focus: t.to });
    e.currentTarget.setPointerCapture(e.pointerId);
    const timer = window.setInterval(() => {
      const d = drag.current;
      const box = scroller.current;
      if (!d?.on || !box) return;
      const r = box.getBoundingClientRect();
      const step = d.y < r.top + EDGE_PX ? -14 : d.y > r.bottom - EDGE_PX ? 14 : 0;
      if (!step) return;
      box.scrollTop += step;
      aim(d);
    }, 30);
    drag.current = { row, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, on: false, target: -1, timer };
    return true;
  };

  const move = (e: PointerEvent<HTMLDivElement>): boolean => {
    const d = drag.current;
    if (!d) return false;
    d.x = e.clientX;
    d.y = e.clientY;
    if (!d.on && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < MOVE_PX) return true;
    d.on = true;
    aim(d);
    return true;
  };

  const up = (): boolean => {
    const d = drag.current;
    if (!d) return false;
    stop();
    if (d.on && d.target >= 0) onMove(d.row, d.target);
    return true;
  };

  return { down, move, up, cancel: stop, dragging: () => drag.current !== null };
}
