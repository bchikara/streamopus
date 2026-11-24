'use client';

import { useCallback, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { RotateCw } from 'lucide-react';
import { cropped, HANDLES, POS, resized, type Handle } from '@/components/tape/setups/scenes/EditorCanvas';
import { snapLines, snapMove } from '@/components/tape/setups/scenes/snap';
import type { EditOverlay } from '@/lib/edit/doc';
import { overlayClock } from '@/lib/edit/overlays';
import { patchAt } from '@/lib/edit/overlayKeys';
import type { Layer } from '@/lib/stage/scene';
import type { Editor } from '../editor';
import { pickOverlay } from './ops';

/**
 * Moving, resizing, cropping and rotating an overlay on the preview: the
 * scene editor's canvas (setups/scenes/EditorCanvas.tsx; OBS and Streamlabs
 * handles, Figma's snapping with guide lines), on top of the edit. The drag
 * maths and the snapping are imported from there, so both feel the same:
 * drag to move, a handle to resize (Shift keeps the shape), Alt + a handle
 * to crop, Cmd/Ctrl to place freely. The knob above the box rotates it,
 * landing on every 45 degrees. A drag is shown live and is one undo step.
 * Keys, with the box focused: arrows nudge (Shift for more).
 * With keyframes, the boxes are where the source is at the playhead and a change goes to the keyframe there
 * (lib/edit/overlayKeys.ts patchAt).
 */

/** The change to an overlay made with the playhead where it is now (its keyframe there, when it has keyframes). */
function patchNow(editor: Editor, doc: Parameters<typeof patchAt>[0], id: string, patch: Partial<Layer>) {
  const o = doc.overlays.find((x) => x.id === id);
  return patchAt(doc, id, patch, o ? overlayClock(doc, o, editor.player.time) : null);
}

type Kind = 'move' | 'rotate' | Handle;
interface Drag { id: string; kind: Kind; crop: boolean; x0: number; y0: number; orig: Layer; moved: boolean }
type Guides = { x: number | null; y: number | null };
const NO_GUIDES: Guides = { x: null, y: null };
const SLOP_PX = 3;
const WORD: Record<'move' | 'rotate' | 'resize' | 'crop', string> = { move: 'Moved', rotate: 'Rotated', resize: 'Resized', crop: 'Cropped' };

const norm = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180;
const frame = (l: Layer) => ({ left: `${l.x}%`, top: `${l.y}%`, width: `${l.w}%`, height: `${l.h}%`, transform: l.rotation ? `rotate(${l.rotation}deg)` : undefined });

/** The change a drag makes to the layer it started on, and the guide lines it snapped to. */
function change(d: Drag, e: PointerEvent, r: DOMRect, others: Layer[]): { patch: Partial<Layer>; guides: Guides } {
  const dx = ((e.clientX - d.x0) / r.width) * 100;
  const dy = ((e.clientY - d.y0) / r.height) * 100;
  const free = e.metaKey || e.ctrlKey;
  const lines = free ? { xs: [], ys: [] } : snapLines(others, d.id);
  if (d.kind === 'move') {
    const sx = snapMove(d.orig.x + dx, d.orig.w, lines.xs);
    const sy = snapMove(d.orig.y + dy, d.orig.h, lines.ys);
    return { patch: { x: d.orig.x + dx + sx.shift, y: d.orig.y + dy + sy.shift }, guides: { x: sx.guide, y: sy.guide } };
  }
  if (d.kind === 'rotate') {
    const cx = r.left + ((d.orig.x + d.orig.w / 2) / 100) * r.width;
    const cy = r.top + ((d.orig.y + d.orig.h / 2) / 100) * r.height;
    const raw = norm((Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI + 90);
    const near = Math.round(raw / 45) * 45;
    return { patch: { rotation: Math.round(!free && Math.abs(raw - near) < 4 ? norm(near) : raw) }, guides: NO_GUIDES };
  }
  if (d.crop) return { patch: cropped(d.orig, d.kind, dx, dy), guides: NO_GUIDES };
  return resized(d.orig, d.kind, dx, dy, e.shiftKey, lines);
}

function useCanvasDrag(editor: Editor, shown: EditOverlay[], box: RefObject<HTMLDivElement | null>) {
  const [guides, setGuides] = useState<Guides>(NO_GUIDES);
  const drag = useRef<Drag | null>(null);
  const live = useRef({ editor, shown });
  live.current = { editor, shown };

  const move = useCallback((e: PointerEvent) => {
    const d = drag.current;
    const r = box.current?.getBoundingClientRect();
    if (!d || !r) return;
    if (!d.moved && Math.abs(e.clientX - d.x0) + Math.abs(e.clientY - d.y0) < SLOP_PX) return;
    d.moved = true;
    const { store } = live.current.editor;
    const c = change(d, e, r, live.current.shown.map((o) => o.layer));
    store.preview(patchNow(live.current.editor, store.base(), d.id, c.patch) ?? store.base());
    setGuides(c.guides);
  }, [box]);
  const end = useCallback(() => {
    const d = drag.current;
    drag.current = null;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    setGuides(NO_GUIDES);
    if (d?.moved) live.current.editor.store.settle(`${WORD[d.kind === 'move' || d.kind === 'rotate' ? d.kind : d.crop ? 'crop' : 'resize']} ${d.orig.name}`);
  }, [move]);
  const start = useCallback((e: ReactPointerEvent, o: EditOverlay, kind: Kind) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    pickOverlay(live.current.editor, o.id);
    drag.current = { id: o.id, kind, crop: e.altKey && kind !== 'move' && kind !== 'rotate', x0: e.clientX, y0: e.clientY, orig: o.layer, moved: false };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  }, [move, end]);
  return { start, guides };
}

function nudge(editor: Editor, o: EditOverlay, e: KeyboardEvent): void {
  const step = e.shiftKey ? 2 : 0.5;
  const by: Record<string, Partial<Layer>> = { ArrowLeft: { x: o.layer.x - step }, ArrowRight: { x: o.layer.x + step }, ArrowUp: { y: o.layer.y - step }, ArrowDown: { y: o.layer.y + step } };
  const patch = by[e.key];
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); pickOverlay(editor, o.id); return; }
  if (!patch) return;
  e.preventDefault();
  e.stopPropagation();
  const next = patchNow(editor, editor.store.doc, o.id, patch);
  if (next) editor.store.commit(next, `Moved ${o.layer.name}`);
}

export function OverlayHandles({ editor, shown, box }: { editor: Editor; /** The overlays on screen now, bottom first. */ shown: EditOverlay[]; box: RefObject<HTMLDivElement | null> }) {
  const { selection, select } = editor;
  const { start, guides } = useCanvasDrag(editor, shown, box);
  const picked = selection?.kind === 'overlay' ? shown.find((o) => o.id === selection.id) : undefined;
  return (
    <div className="absolute inset-0 select-none" data-testid="edit-overlay-handles">
      {picked && <div aria-hidden className="pointer-events-auto absolute inset-0" onPointerDown={() => select(null)} />}
      {shown.map((o) => (
        <div key={o.id} role="button" tabIndex={0} data-overlay={o.id} aria-pressed={picked?.id === o.id} aria-label={`${o.layer.name} on the canvas. Drag to move it; arrow keys nudge it.`}
          onPointerDown={(e) => start(e, o, 'move')} onKeyDown={(e) => nudge(editor, o, e)}
          className="pointer-events-auto absolute cursor-move touch-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white" style={frame(o.layer)} />
      ))}
      {picked && (
        <div className="pointer-events-none absolute outline outline-2 outline-[#C7F000]" style={frame(picked.layer)}>
          {HANDLES.map((h) => <span key={h} data-handle={h} onPointerDown={(e) => start(e, picked, h)} className="pointer-events-auto absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 touch-none rounded-[3px] border-2 border-[#C7F000] bg-black" style={{ left: POS[h].left, top: POS[h].top, cursor: POS[h].cursor }} />)}
          <span aria-hidden className="absolute left-1/2 top-0 h-5 w-px -translate-x-1/2 -translate-y-full bg-[#C7F000]" />
          <span data-handle="rotate" title="Drag to rotate" onPointerDown={(e) => start(e, picked, 'rotate')} className="pointer-events-auto absolute left-1/2 top-0 grid h-5 w-5 -translate-x-1/2 -translate-y-[calc(100%+18px)] cursor-grab touch-none place-items-center rounded-full border-2 border-[#C7F000] bg-black text-[#C7F000]"><RotateCw size={10} aria-hidden /></span>
        </div>
      )}
      {guides.x !== null && <div aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-[#FF3B1F]" style={{ left: `${guides.x}%` }} />}
      {guides.y !== null && <div aria-hidden className="pointer-events-none absolute inset-x-0 h-px bg-[#FF3B1F]" style={{ top: `${guides.y}%` }} />}
    </div>
  );
}
