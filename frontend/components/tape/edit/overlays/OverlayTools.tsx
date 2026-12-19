'use client';

import { useEffect, type PointerEvent, type RefObject } from 'react';
import type { EditOverlay } from '@/lib/edit/doc';
import type { ShapeMask } from '@/lib/edit/shapeMask';
import type { Editor } from '../editor';
import { MaskHandles } from '../mask/MaskHandles';
import { colourOfVideo, overlayTools, pointInVideo, useOverlayTools } from './toolState';

/**
 * The added layer's tools on the preview, above the move handles (OverlayHandles.tsx): the shape mask's handles
 * in the layer's box (mask/MaskHandles.tsx) and, for a keyed video, a click on the picture that picks the screen
 * colour (Premiere's Ultra Key and CapCut's Chroma key both pick it on the viewer). Esc puts either away.
 */

const box = (o: EditOverlay) => ({ left: `${o.layer.x}%`, top: `${o.layer.y}%`, width: `${o.layer.w}%`, height: `${o.layer.h}%`, transform: o.layer.rotation ? `rotate(${o.layer.rotation}deg)` : undefined });

/** Writes an overlay's mask from the latest document; `done` makes it one undo step. */
function writeMask(editor: Editor, id: string, next: ShapeMask, done: boolean): void {
  const doc = editor.store.current();
  editor.store.preview({ ...doc, overlays: doc.overlays.map((o) => (o.id === id ? { ...o, mask: next } : o)) });
  if (done) editor.store.settle(`Moved the mask of ${doc.overlays.find((o) => o.id === id)?.layer.name ?? 'a layer'}`);
}

function pickAt(editor: Editor, host: HTMLElement | null, o: EditOverlay, e: PointerEvent<HTMLDivElement>): void {
  e.stopPropagation();
  const frame = host?.querySelector(`[data-layer="${CSS.escape(o.layer.id)}"]`);
  const video = frame?.querySelector('video');
  const shown = frame?.querySelector('canvas') ?? video;
  if (!video || !shown) return;
  const at = pointInVideo(shown.getBoundingClientRect(), video.videoWidth, video.videoHeight, String(o.layer.props.fit ?? 'cover'), e.clientX, e.clientY);
  const colour = at ? colourOfVideo(video, at.u, at.v) : null;
  if (!colour || !o.key) return;
  const doc = editor.store.current();
  editor.store.commit({ ...doc, overlays: doc.overlays.map((x) => (x.id === o.id && x.key ? { ...x, key: { ...x.key, color: colour } } : x)) }, `${o.layer.name}: screen colour`);
  overlayTools.setPick(null);
}

export function OverlayTools({ editor, shown, host }: { editor: Editor; shown: EditOverlay[]; host: RefObject<HTMLElement | null> }) {
  const tools = useOverlayTools();
  const masked = tools.mask ? shown.find((o) => o.id === tools.mask && o.mask) : undefined;
  const picking = tools.pick ? shown.find((o) => o.id === tools.pick && o.key) : undefined;
  useEffect(() => {
    if (!tools.mask && !tools.pick) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); overlayTools.setMask(null); } };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [tools.mask, tools.pick]);
  return (
    <>
      {masked?.mask && (
        <div className="absolute" style={box(masked)}>
          <MaskHandles mask={masked.mask} label={masked.layer.name} onChange={(next, done) => writeMask(editor, masked.id, next, done)} />
        </div>
      )}
      {picking && (
        <div data-testid="overlay-key-pick" className="pointer-events-auto absolute z-[5] cursor-crosshair outline outline-2 -outline-offset-2 outline-[#C7F000]" style={box(picking)}
          onPointerDown={(e) => pickAt(editor, host.current, picking, e)} />
      )}
    </>
  );
}
