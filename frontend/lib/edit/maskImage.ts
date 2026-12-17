import type { CSSProperties } from 'react';
import { maskLevels, type ShapeMask } from './shapeMask';

/**
 * A shape mask (shapeMask.ts) as a CSS mask: the opacity of every pixel drawn into an image the size of the box
 * it covers (at most MAX_SIDE on its long side), stretched over the box. The export draws a camera's mask with the
 * same formula at the tile's size (backend services/export/maskFilter.ts); added images and videos are drawn by the
 * same components in the export's page, so they get this very image.
 */

const MAX_SIDE = 1920;
const KEEP = 24;
const made = new Map<string, string>();
const decoding = new Set<string>();

/** Mask images still being decoded (the export's layer page waits for none before it takes a frame). */
export const masksPending = (): number => decoding.size;

/** The pixel size the mask image is drawn at for a box `w` by `h`. */
export function maskSize(w: number, h: number): { w: number; h: number } {
  const k = Math.min(1, MAX_SIDE / Math.max(1, w, h));
  return { w: Math.max(2, Math.round(w * k)), h: Math.max(2, Math.round(h * k)) };
}

/** The mask as a PNG data URL (white, its opacity the mask), drawn once per mask and size. Null without a document. */
export function maskDataUrl(mask: ShapeMask, w: number, h: number): string | null {
  if (typeof document === 'undefined') return null;
  const size = maskSize(w, h);
  const key = `${size.w}x${size.h}:${JSON.stringify(mask)}`;
  const hit = made.get(key);
  if (hit) { made.delete(key); made.set(key, hit); return hit; }
  const canvas = document.createElement('canvas');
  canvas.width = size.w;
  canvas.height = size.h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const levels = maskLevels(mask, size.w, size.h);
  const img = ctx.createImageData(size.w, size.h);
  for (let i = 0; i < levels.length; i++) { const o = i * 4; img.data[o] = 255; img.data[o + 1] = 255; img.data[o + 2] = 255; img.data[o + 3] = levels[i]; }
  ctx.putImageData(img, 0, 0);
  const url = canvas.toDataURL('image/png');
  made.set(key, url);
  const warm = new Image();
  decoding.add(url);
  warm.src = url;
  void warm.decode().catch(() => undefined).finally(() => decoding.delete(url));
  while (made.size > KEEP) { const first = made.keys().next().value; if (first === undefined) break; made.delete(first); }
  return url;
}

/** The CSS that masks a box `w` by `h` pixels with `mask`; empty when there is none. */
export function maskStyle(mask: ShapeMask | undefined, w: number, h: number): CSSProperties {
  if (!mask || w <= 0 || h <= 0) return {};
  const url = maskDataUrl(mask, w, h);
  if (!url) return {};
  const image = `url("${url}")`;
  return { maskImage: image, WebkitMaskImage: image, maskSize: '100% 100%', WebkitMaskSize: '100% 100%', maskRepeat: 'no-repeat', WebkitMaskRepeat: 'no-repeat', maskMode: 'alpha' };
}
