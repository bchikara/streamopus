'use client';

import { useCallback, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { sourceToEdited, spans, type EditDoc } from '@/lib/edit/doc';
import { overlayPieces } from '@/lib/edit/overlays';
import { snapTo } from '@/lib/edit/snap';
import { moveSound, setFade, soundEnd, soundLength, trimSound } from '@/lib/edit/sounds';
import type { Editor } from '../editor';
import { fileLength, pickSound } from '../sound/ops';
import { groupName } from '@/lib/edit/groupOps';
import { itemsOf, type Item } from '@/lib/edit/selection';
import { groupDragged, isPicked, pickWith, setAnchor, wantsMulti, type Mods } from '../selection/ops';
import type { TimelineView } from './useTimelineView';

/**
 * Pointer gestures on the sound lanes, the same as on the overlay lanes
 * (useRowDrag.ts): drag a sound to move it, drag an end to trim it inside its
 * file, drag a fade handle (the small square at a top corner, Final Cut's and
 * Premiere's audio fade handles) to lengthen a fade. Moves and trims snap to
 * the playhead, cuts, markers and the other sounds and overlays; hold
 * Cmd/Ctrl not to. A drag shows live and is one undo step.
 */

const SNAP_PX = 8;
const SLOP_PX = 3;

export type SoundGrab = { kind: 'move' | 'start' | 'end' | 'fadeIn' | 'fadeOut'; id: string };
type Drag = SoundGrab & { /** The picked items moving together, when this sound is part of a multi-selection. */ group?: Item[]; /** Shift/Cmd held at the press: a press that does not move picks with them instead. */ mods?: Mods; x0: number; t0: number; length: number; fade: number; points: number[]; moved: boolean; name: string };

function snapPoints(editor: Editor, doc: EditDoc, except: string): number[] {
  const pins = editor.pins.map((p) => sourceToEdited(doc, p.at)).filter((v): v is number => v !== null);
  const sounds = doc.sounds.filter((s) => s.id !== except).flatMap((s) => [s.at, soundEnd(s)]);
  const overlays = doc.overlays.flatMap((o) => overlayPieces(doc, o).flatMap((p) => [p.from, p.to]));
  return [editor.player.time, ...pins, ...sounds, ...overlays, ...spans(doc).flatMap((s) => [s.from, s.to])];
}

function dragged(editor: Editor, view: TimelineView, d: Drag, e: PointerEvent): { doc: EditDoc | null; snap: number | null } {
  const base = editor.store.base();
  const s = base.sounds.find((x) => x.id === d.id);
  if (!s) return { doc: null, snap: null };
  const dx = (e.clientX - d.x0) / view.pps;
  if (d.kind === 'fadeIn' || d.kind === 'fadeOut') return { doc: setFade(base, d.id, d.kind === 'fadeIn' ? 'in' : 'out', d.fade + (d.kind === 'fadeIn' ? dx : -dx)), snap: null };
  const within = e.metaKey || e.ctrlKey ? 0 : SNAP_PX / view.pps;
  const head = snapTo(d.t0 + dx, d.points, within);
  if (d.kind === 'move' && d.group) return { doc: groupDragged(editor, d.group, head.value - d.t0), snap: head.to };
  if (d.kind === 'move') {
    const tail = snapTo(d.t0 + dx + d.length, d.points, within);
    const byTail = tail.to !== null && (head.to === null || Math.abs(tail.value - d.t0 - dx - d.length) < Math.abs(head.value - d.t0 - dx));
    return { doc: moveSound(base, d.id, byTail ? tail.value - d.length : head.value), snap: byTail ? tail.to : head.to };
  }
  return { doc: trimSound(base, d.id, d.kind, Math.max(0, head.value), fileLength(s, editor)), snap: head.to };
}

const LABEL: Record<SoundGrab['kind'], string> = { move: 'Moved', start: 'Trimmed', end: 'Trimmed', fadeIn: 'Fade in of', fadeOut: 'Fade out of' };

export function useSoundDrag(editor: Editor, view: TimelineView) {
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
    if (d?.mods && !d.moved) pickWith(live.current.editor, { kind: 'sound', id: d.id }, d.mods);
    else if (d?.group && !d.moved) pickSound(live.current.editor, d.id);
    if (d?.moved) live.current.editor.store.settle(d.group ? `Moved ${groupName(d.group)}` : `${LABEL[d.kind]} ${d.name}`);
  }, [move]);
  const start = useCallback((e: ReactPointerEvent, grab: SoundGrab) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const now = live.current.editor;
    const doc = now.store.base();
    const s = doc.sounds.find((x) => x.id === grab.id);
    if (!s) return;
    const item = { kind: 'sound' as const, id: s.id };
    // Shift/Cmd: a click picks with them (multi-select); a drag still moves, Cmd turning snapping off as before.
    const mods = grab.kind === 'move' && wantsMulti(e) ? { shiftKey: e.shiftKey, metaKey: e.metaKey, ctrlKey: e.ctrlKey } : undefined;
    // A sound that is part of a multi-selection drags the whole group.
    const group = grab.kind === 'move' && now.selection?.kind === 'many' && isPicked(now.selection, 'sound', s.id) ? itemsOf(now.selection) : undefined;
    if (!group && !mods) { pickSound(now, s.id); setAnchor(item); }
    const t0 = grab.kind === 'end' ? soundEnd(s) : s.at;
    const fade = grab.kind === 'fadeIn' ? s.fadeIn ?? 0 : s.fadeOut ?? 0;
    drag.current = { ...grab, ...(group ? { group } : {}), ...(mods ? { mods } : {}), x0: e.clientX, t0, length: soundLength(s), fade, points: snapPoints(now, doc, s.id), moved: false, name: s.name };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  }, [move, end]);
  return { start, snapAt };
}
