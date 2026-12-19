'use client';

import { useCallback, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { editedToSource, sourceToEdited, spans, type EditDoc } from '@/lib/edit/doc';
import { moveBoundary } from '@/lib/edit/layouts';
import { moveOverlay, overlayPieces, trimOverlay } from '@/lib/edit/overlays';
import { snapTo } from '@/lib/edit/snap';
import type { Editor } from '../editor';
import { pickOverlay } from '../overlays/ops';
import { groupName } from '@/lib/edit/groupOps';
import { itemsOf, type Item } from '@/lib/edit/selection';
import { groupDragged, isPicked, pickWith, setAnchor, wantsMulti, type Mods } from '../selection/ops';
import type { TimelineView } from './useTimelineView';

/**
 * Pointer gestures on the rows under the clips: drag an overlay to move it in
 * time, drag one of its ends to trim it, drag the start of a layout section.
 * Everything snaps to the playhead, cuts, markers and the other overlays
 * within a few pixels (Riverside: "overlays snap to cuts, scenes and
 * sections"); hold Cmd/Ctrl not to. A drag shows live and is one undo step.
 * Shift- or Cmd/Ctrl-pressing an overlay adds it to a multi-selection instead;
 * dragging one that is part of a multi-selection moves the whole group.
 */

const SNAP_PX = 8;
const SLOP_PX = 3;

export type RowGrab = { kind: 'move'; id: string } | { kind: 'trim'; id: string; edge: 'start' | 'end' } | { kind: 'boundary'; id: string };
type Drag = RowGrab & { /** The picked items moving together, when this overlay is part of a multi-selection. */ group?: Item[]; /** Shift/Cmd held at the press: a press that does not move picks with them instead. */ mods?: Mods; x0: number; /** EDITED time of the dragged edge (the start, for a move) when the drag began. */ t0: number; length: number; points: number[]; moved: boolean; name: string };

/** Where a dragged edge may land exactly: the playhead, clip edges, markers and the other overlays' ends (EDITED seconds). */
function snapPoints(editor: Editor, doc: EditDoc, except: string): number[] {
  const pins = editor.pins.map((p) => sourceToEdited(doc, p.at)).filter((v): v is number => v !== null);
  const others = doc.overlays.filter((o) => o.id !== except).flatMap((o) => overlayPieces(doc, o).flatMap((p) => [p.from, p.to]));
  return [editor.player.time, ...pins, ...others, ...spans(doc).flatMap((s) => [s.from, s.to])];
}

function begin(editor: Editor, grab: RowGrab, x0: number): Drag | null {
  const doc = editor.store.base();
  if (grab.kind === 'boundary') {
    const l = doc.layouts.find((x) => x.id === grab.id);
    const t0 = l ? sourceToEdited(doc, l.at) : null;
    return l && t0 !== null ? { ...grab, x0, t0, length: 0, points: snapPoints(editor, doc, ''), moved: false, name: '' } : null;
  }
  const o = doc.overlays.find((x) => x.id === grab.id);
  const parts = o ? overlayPieces(doc, o) : [];
  if (!o || parts.length === 0) return null;
  const from = parts[0].from;
  const to = parts[parts.length - 1].to;
  return { ...grab, x0, t0: grab.kind === 'trim' && grab.edge === 'end' ? to : from, length: to - from, points: snapPoints(editor, doc, o.id), moved: false, name: o.layer.name };
}

/** The document a drag has made so far, and the EDITED time it snapped to. */
function dragged(editor: Editor, view: TimelineView, d: Drag, e: PointerEvent): { doc: EditDoc | null; snap: number | null } {
  const base = editor.store.base();
  const raw = d.t0 + (e.clientX - d.x0) / view.pps;
  const within = e.metaKey || e.ctrlKey ? 0 : SNAP_PX / view.pps;
  const head = snapTo(raw, d.points, within);
  if (d.kind === 'move' && d.group) return { doc: groupDragged(editor, d.group, head.value - d.t0), snap: head.to };
  if (d.kind === 'move') {
    const tail = snapTo(raw + d.length, d.points, within);
    const byTail = tail.to !== null && (head.to === null || Math.abs(tail.value - raw - d.length) < Math.abs(head.value - raw));
    return { doc: moveOverlay(base, d.id, byTail ? tail.value - d.length : head.value, editor.source.duration), snap: byTail ? tail.to : head.to };
  }
  if (d.kind === 'trim') return { doc: trimOverlay(base, d.id, d.edge, Math.max(0, head.value)), snap: head.to };
  return { doc: moveBoundary(base, d.id, editedToSource(base, Math.max(0, head.value)), editor.source.duration), snap: head.to };
}

export function useRowDrag(editor: Editor, view: TimelineView) {
  const [snapAt, setSnapAt] = useState<number | null>(null);
  const drag = useRef<Drag | null>(null);
  const live = useRef({ editor, view });
  live.current = { editor, view };

  const move = useCallback((e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (!d.moved && Math.abs(e.clientX - d.x0) < SLOP_PX) return;
    d.moved = true;
    const { store } = live.current.editor;
    const now = dragged(live.current.editor, live.current.view, d, e);
    store.preview(now.doc ?? store.base());
    setSnapAt(now.doc ? now.snap : null);
  }, []);
  const end = useCallback(() => {
    const d = drag.current;
    drag.current = null;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    setSnapAt(null);
    if (d?.mods && !d.moved) pickWith(live.current.editor, { kind: 'overlay', id: d.id }, d.mods);
    else if (d?.group && !d.moved) pickOverlay(live.current.editor, d.id);
    if (d?.moved) live.current.editor.store.settle(d.kind === 'boundary' ? 'Moved a layout change' : d.group ? `Moved ${groupName(d.group)}` : d.kind === 'move' ? `Moved ${d.name}` : `Trimmed ${d.name}`);
  }, [move]);
  const start = useCallback((e: ReactPointerEvent, grab: RowGrab) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const now = live.current.editor;
    const item = { kind: 'overlay' as const, id: grab.id };
    // Shift/Cmd: a click picks with them (multi-select); a drag still moves, Cmd turning snapping off as before.
    const mods = grab.kind === 'move' && wantsMulti(e) ? { shiftKey: e.shiftKey, metaKey: e.metaKey, ctrlKey: e.ctrlKey } : undefined;
    // A layer that is part of a multi-selection drags the whole group (Final Cut, Premiere).
    const group = grab.kind === 'move' && now.selection?.kind === 'many' && isPicked(now.selection, 'overlay', grab.id) ? itemsOf(now.selection) : undefined;
    if (grab.kind !== 'boundary' && !group && !mods) { pickOverlay(now, grab.id); setAnchor(item); }
    const started = begin(now, grab, e.clientX);
    drag.current = started ? { ...started, ...(group ? { group } : {}), ...(mods ? { mods } : {}) } : started;
    if (!drag.current) return;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  }, [move, end]);
  return { start, /** EDITED time an edge is snapped to right now. */ snapAt };
}
