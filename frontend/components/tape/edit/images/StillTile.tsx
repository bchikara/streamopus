'use client';

import type { EditSource } from '@/lib/edit/api';
import type { EditFormat } from '@/lib/edit/doc';
import { canvasOf } from '@/lib/edit/layout';
import { imageView, placement, type ImageLook } from '@/lib/edit/keyframes';
import { stillUrl } from './imageUi';

/**
 * An image clip on the preview canvas: the whole picture placed so the view of the moment
 * (lib/edit/keyframes.ts imageView: Fit or Fill, Ken Burns) fills the canvas. Computed from the clock
 * every frame with no CSS transition, so scrubbing, pausing and the export land on the same framing.
 * The export frames it with ffmpeg from the same numbers (backend services/export/stillGraph.ts).
 */

export function placeStill(still: NonNullable<EditSource['still']>, format: EditFormat, look: ImageLook | undefined, offset: number, len: number) {
  return placement(imageView({ w: still.width, h: still.height }, canvasOf(format), look, offset, len));
}

export function StillTile({ still, format, look, offset, len }: { still: NonNullable<EditSource['still']>; format: EditFormat; look: ImageLook | undefined; offset: number; len: number }) {
  const p = placeStill(still, format, look, offset, len);
  return (
    <div data-testid="edit-still" className="absolute inset-0 overflow-hidden">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={stillUrl(still)} alt="" draggable={false} className="absolute max-w-none select-none" data-view={`${p.x.toFixed(5)},${p.y.toFixed(5)},${p.w.toFixed(5)},${p.h.toFixed(5)}`}
        style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%`, width: `${p.w * 100}%`, height: `${p.h * 100}%`, transition: 'none' }} />
    </div>
  );
}

/** The same picture drawn on a canvas (a transition's side, preview/TransitionLayer.tsx). */
export function drawStill(ctx: CanvasRenderingContext2D, img: HTMLImageElement, still: NonNullable<EditSource['still']>, format: EditFormat, look: ImageLook | undefined, offset: number, len: number): void {
  if (!img.complete || !img.naturalWidth) return;
  const { width: W, height: H } = ctx.canvas;
  const p = placeStill(still, format, look, offset, len);
  ctx.drawImage(img, p.x * W, p.y * H, p.w * W, p.h * H);
}
