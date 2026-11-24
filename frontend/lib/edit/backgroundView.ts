import { BLUR_SHARE, keyYuv, spillType, type PictureBackground } from './background';
import { orientedSize, type Picture, type Placement, type Size } from './picture';

/**
 * The preview's numbers for a removed background (background.ts), worked out once per frame and handed to the
 * WebGL compositor (components/tape/edit/background/compositor.ts). Pure, so the check can compare them with
 * the export's: where each tile pixel reads the file (the picture's framing as one affine map, the same one
 * picture.ts `placement` gives the export's crop and scale), how an image covers the tile, and the blur.
 */

/** Tile pixel (x, y) to the file's picture (u, v in 0..1, top-left origin): u = a*x + b*y + c, v = d*x + e*y + f. */
export type Affine = [number, number, number, number, number, number];

/** Where a tile pixel lands in the file's picture: placement undone, then the flips and the rotation (sample.ts tileToFrame, unclamped). */
export function tileToSource(place: Placement, p: Picture | undefined, src: Size, px: number, py: number): { u: number; v: number } {
  const o = orientedSize(p, src);
  let ox = (px - place.left) / place.scale;
  let oy = (py - place.top) / place.scale;
  if (p?.flipH) ox = o.w - ox;
  if (p?.flipV) oy = o.h - oy;
  let sx = ox;
  let sy = oy;
  if (p?.rotate === 90) { sx = oy; sy = src.h - ox; }
  else if (p?.rotate === 180) { sx = src.w - ox; sy = src.h - oy; }
  else if (p?.rotate === 270) { sx = src.w - oy; sy = ox; }
  return { u: sx / src.w, v: sy / src.h };
}

/** The framing as one affine map (it is one: a scale, a shift, flips and quarter turns). */
export function framingAffine(place: Placement, p: Picture | undefined, src: Size): Affine {
  const o = tileToSource(place, p, src, 0, 0);
  const x = tileToSource(place, p, src, 1, 0);
  const y = tileToSource(place, p, src, 0, 1);
  return [x.u - o.u, y.u - o.u, o.u, x.v - o.v, y.v - o.v, o.v];
}

/** How an image covers a tile (the export's scale to cover + centre crop): uv = offset + (x / w, y / h) * scale. */
export function coverImage(img: Size, tile: Size): { scale: [number, number]; offset: [number, number] } {
  const k = Math.max(tile.w / img.w, tile.h / img.h);
  const sw = tile.w / k / img.w;
  const sh = tile.h / k / img.h;
  return { scale: [sw, sh], offset: [(1 - sw) / 2, (1 - sh) / 2] };
}

/** Blur sigma in tile pixels (the export blurs the framed tile with gblur at this sigma). */
export const tileBlurSigma = (bg: PictureBackground, tileH: number): number => Math.max(0.5, (bg.blur ?? 0.5) * BLUR_SHARE * tileH);

/** The key colour as the shader takes it: its chroma (0..255) and which channel the spill is in. */
export function keyUniforms(bg: PictureBackground): { uv: [number, number]; blue: boolean } | null {
  if (bg.method !== 'key' || !bg.key) return null;
  const [, u, v] = keyYuv(bg.key.color);
  return { uv: [u, v], blue: spillType(bg.key.color) === 'blue' };
}
