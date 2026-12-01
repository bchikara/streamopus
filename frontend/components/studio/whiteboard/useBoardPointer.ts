'use client';

import { useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { normalizePoint } from '@/lib/stage/annotation';
import { bounds, itemsAt, PAGE_H, PAGE_W, type BoardOp, type Box, type Item, type Page } from '@/lib/stage/whiteboardDoc';
import type { BoardShift } from '@/components/stage/BoardView';
import { newCid } from './useWhiteboard';

/**
 * Pointer input on the whiteboard page, tool by tool (Excalidraw and FigJam
 * behave the same way): pen and highlighter stream points as they are drawn;
 * shapes show a draft while dragging and land on release; the eraser hides
 * what it passes over and removes it all on release (one step to undo);
 * select picks the top item and drags it; text and sticky note open an editor
 * where you click.
 */

export type BoardTool = 'select' | 'pen' | 'hl' | 'line' | 'arrow' | 'rect' | 'ellipse' | 'text' | 'note' | 'eraser';
export const WIDTH: Record<'pen' | 'hl' | 'shape', number> = { pen: 4, hl: 26, shape: 5 };
export const TEXT_SIZE = 40;
const ERASER_R = 10;
const MIN_STEP = 2;

export interface TextEdit { x: number; y: number; kind: 'text' | 'note'; id: string | null; text: string; color: string }

type Gesture =
  | { kind: 'stroke'; id: string; last: [number, number] }
  | { kind: 'shape'; x: number; y: number }
  | { kind: 'erase' }
  | { kind: 'move'; x: number; y: number }
  | null;

interface Args { page: Page | undefined; tool: BoardTool; color: string; queue: (op: BoardOp) => void; onEdit: (e: TextEdit) => void }

const toPage = (e: ReactMouseEvent<HTMLElement>): [number, number] => {
  const [u, v] = normalizePoint(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect());
  return [Math.round(u * PAGE_W * 10) / 10, Math.round(v * PAGE_H * 10) / 10];
};

/** A press on the page: the gesture it starts, a stroke's first point, or what the select tool picked. */
function startGesture(tool: BoardTool, x: number, y: number, page: Page, color: string): { g: Gesture; op?: BoardOp; select?: string[] } {
  if (tool === 'pen' || tool === 'hl') {
    const id = newCid();
    return { g: { kind: 'stroke', id, last: [x, y] }, op: { t: 'add', p: page.id, item: { id, by: '', k: tool, c: color, w: WIDTH[tool], pts: [x, y] } } };
  }
  if (tool === 'eraser') return { g: { kind: 'erase' } };
  if (tool === 'select') {
    const top = itemsAt(page, x, y, 6)[0];
    return { g: top ? { kind: 'move', x, y } : null, select: top ? [top] : [] };
  }
  return { g: { kind: 'shape', x, y } };
}

/** What a finished gesture puts on the board: one op, so one undo step. */
function finishOp(g: Gesture, p: string, erasing: ReadonlySet<string>, shift: BoardShift | null, draft: Item | null): BoardOp | null {
  if (g?.kind === 'erase' && erasing.size) return { t: 'del', p, ids: [...erasing] };
  if (g?.kind === 'move' && shift && (shift.dx || shift.dy)) return { t: 'move', p, ids: [...shift.ids], dx: shift.dx, dy: shift.dy };
  if (g?.kind === 'shape' && draft && 'x1' in draft && Math.hypot(draft.x2 - draft.x1, draft.y2 - draft.y1) > 4) return { t: 'add', p, item: { ...draft, id: newCid() } };
  return null;
}

export function useBoardPointer({ page, tool, color, queue, onEdit }: Args) {
  const gesture = useRef<Gesture>(null);
  const [draft, setDraft] = useState<Item | null>(null);
  const [erasing, setErasing] = useState<Set<string>>(() => new Set());
  const selection = useSelection(page, queue);
  const { selected, setSelected } = selection;
  const [shift, setShift] = useState<BoardShift | null>(null);
  const p = page?.id ?? '';

  const eraseAt = (x: number, y: number) => {
    const hit = itemsAt(page, x, y, ERASER_R);
    if (hit.length) setErasing((cur) => (hit.every((id) => cur.has(id)) ? cur : new Set([...cur, ...hit])));
  };

  const editAt = (x: number, y: number) => {
    const hit = page?.items.find((it) => it.id === itemsAt(page, x, y, 0)[0]);
    if (hit && (hit.k === 'text' || hit.k === 'note')) onEdit({ x: hit.x, y: hit.y, kind: hit.k, id: hit.id, text: hit.text, color: hit.c });
    else if (tool === 'text' || tool === 'note') onEdit({ x, y, kind: tool, id: null, text: '', color });
  };

  const onDown = (e: ReactPointerEvent<HTMLElement>) => {
    if (!page || e.button > 0) return;
    const [x, y] = toPage(e);
    // The editor opens under the pointer and focuses itself; without this the mousedown that follows
    // moves focus back to the surface, the editor blurs at once and the text or note is never made.
    if (tool === 'text' || tool === 'note') { e.preventDefault(); return editAt(x, y); }
    e.currentTarget.setPointerCapture(e.pointerId);
    const start = startGesture(tool, x, y, page, color);
    gesture.current = start.g;
    if (start.op) queue(start.op);
    if (start.select) setSelected(start.select);
    if (tool === 'eraser') eraseAt(x, y);
  };

  const onMove = (e: ReactPointerEvent<HTMLElement>) => {
    const g = gesture.current;
    if (!g) return;
    const [x, y] = toPage(e);
    if (g.kind === 'stroke') {
      if (Math.hypot(x - g.last[0], y - g.last[1]) < MIN_STEP) return;
      g.last = [x, y];
      queue({ t: 'pts', p, id: g.id, pts: [x, y] });
    } else if (g.kind === 'erase') eraseAt(x, y);
    else if (g.kind === 'move') setShift({ ids: new Set(selected), dx: x - g.x, dy: y - g.y });
    else if (tool === 'line' || tool === 'arrow' || tool === 'rect' || tool === 'ellipse') {
      setDraft({ id: 'draft', by: '', k: tool, c: color, w: WIDTH.shape, x1: g.x, y1: g.y, x2: x, y2: y });
    }
  };

  const onUp = () => {
    const op = finishOp(gesture.current, p, erasing, shift, draft);
    gesture.current = null;
    if (op) queue(op);
    setErasing(new Set());
    setShift(null);
    setDraft(null);
  };

  const onDouble = (e: ReactMouseEvent<HTMLElement>) => {
    if (tool !== 'select' || !page) return;
    const [x, y] = toPage(e);
    editAt(x, y);
  };

  return { onDown, onMove, onUp, onDouble, draft, erasing, shift, ...selection };
}

/** The picked item: its outline, Delete to remove it. */
function useSelection(page: Page | undefined, queue: (op: BoardOp) => void) {
  const [selected, setSelected] = useState<string[]>([]);
  const sel = page?.items.filter((it) => selected.includes(it.id)) ?? [];
  const box: Box | null = sel.length === 1 ? bounds(sel[0]) : null;
  const removeSelected = () => {
    if (!selected.length || !page) return;
    queue({ t: 'del', p: page.id, ids: selected });
    setSelected([]);
  };
  return { selected, setSelected, box, hasSelection: sel.length > 0, removeSelected, clearSelection: () => setSelected([]) };
}
