import { MASK_LIMITS, type ShapeMask } from '../../../../lib/edit/shapeMask';

/** Moving and sizing a shape mask by hand (MaskHandles.tsx), in shares of the layer's box. Pure. */

export type Corner = 'nw' | 'ne' | 'sw' | 'se';
export interface Drag { kind: 'move' | Corner; x0: number; y0: number; orig: ShapeMask; moved: boolean }

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const MIN = MASK_LIMITS.size[0];

/** The mask after a drag of (dx, dy), in shares of the box. */
export function dragMask(d: Pick<Drag, 'kind' | 'orig'>, dx: number, dy: number, keepShape: boolean): ShapeMask {
  const o = d.orig;
  if (d.kind === 'move') return { ...o, x: r3(Math.min(1, Math.max(-o.w, o.x + dx))), y: r3(Math.min(1, Math.max(-o.h, o.y + dy))) };
  const west = d.kind === 'nw' || d.kind === 'sw';
  const north = d.kind === 'nw' || d.kind === 'ne';
  let w = Math.max(MIN, Math.min(1, o.w + (west ? -dx : dx)));
  let h = Math.max(MIN, Math.min(1, o.h + (north ? -dy : dy)));
  if (keepShape) { const k = Math.max(w / o.w, h / o.h); w = Math.min(1, o.w * k); h = Math.min(1, o.h * k); }
  return { ...o, x: r3(west ? o.x + o.w - w : o.x), y: r3(north ? o.y + o.h - h : o.y), w: r3(w), h: r3(h) };
}

