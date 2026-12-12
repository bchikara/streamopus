import { maskExpr } from '../../utils/shapeMask';
import type { Picture } from '../../utils/picture';

/**
 * A camera's or screen's shape mask (utils/shapeMask.ts) in the export: the finished tile (colour, framing,
 * background) gets an opacity that is its own opacity times the mask, before it is laid on the canvas
 * (tileMotion.ts), so the mask moves with a keyframed tile as the preview's CSS mask does.
 *
 *   tile -> yuva444p -> split: picture | alpha
 *   mask: one grey frame the tile's size, drawn once by geq with the preview's formula (maskExpr), held
 *   alpha x mask (blend multiply) -> alphamerge onto the picture
 *
 * The mask frame is drawn once and repeated by blend's framesync (its second input ends, the last frame is held),
 * so the per-pixel expression costs one frame, not one per frame.
 */

interface MaskTile { kind: string; w: number; h: number; picture?: Picture }

/** The mask a tile is drawn with, when it has one (cameras and screens). */
export const maskOf = (t: MaskTile) => (t.kind === 'voice' ? undefined : t.picture?.mask);

/** Statements taking `[from]` to `[to]` with the mask applied; empty when the tile has no mask (then `to` is not made). */
export function maskFilters(t: MaskTile, from: string, to: string, id: string, fps: number): string[] {
  const mask = maskOf(t);
  if (!mask) return [];
  const expr = maskExpr(mask, t.w, t.h);
  return [
    `[${from}]format=yuva444p,split[${id}p][${id}c]`,
    `[${id}c]alphaextract[${id}a]`,
    `color=c=black:s=${t.w}x${t.h}:r=${fps},trim=end_frame=1,format=gray,geq=lum='${expr}'[${id}m]`,
    `[${id}a][${id}m]blend=all_mode=multiply[${id}b]`,
    `[${id}p][${id}b]alphamerge[${to}]`,
  ];
}

/** The label to lay on the canvas: the masked tile when it has a mask (statements added to `filters`), else `from`. */
export function maskedTile(t: MaskTile, filters: string[], from: string, id: string, fps: number): string {
  const made = maskFilters(t, from, `${id}o`, id, fps);
  if (!made.length) return from;
  filters.push(...made);
  return `${id}o`;
}
