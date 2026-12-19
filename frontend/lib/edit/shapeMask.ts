/**
 * A shape mask on a picture or an added layer (edit-mask-chroma-stabilize): a rectangle, rounded rectangle or
 * ellipse placed inside the layer's own box, with a soft edge (feather) and an invert. Outside the shape (or
 * inside it, inverted) the layer is see-through, so what is under it shows.
 *
 * The numbers here decide the picture in both places: the editor preview draws `maskAlpha` into an image used as
 * a CSS mask, and the export draws a camera or screen tile with ffmpeg geq running `maskExpr`, the very same
 * formula (added images and videos are drawn by the editor's own components in both places).
 * backend/src/utils/shapeMask.ts is this file's twin (checked equal by
 * backend/src/services/export/__checks__/export-mask.check.ts).
 *
 * Distance to the edge, in pixels of the box (negative inside): a rounded rectangle's exact signed distance
 * (a plain rectangle is one with no rounding), an ellipse's distance scaled from its normalised radius. Opacity
 * is a straight ramp of `feather` pixels centred on the edge (at least one pixel, so a hard edge is still smooth).
 */

export type MaskShape = 'rect' | 'rounded' | 'ellipse';
export interface ShapeMask {
  shape: MaskShape;
  /** The shape's box, 0..1 of the layer's box (left, top, width, height). */ x: number; y: number; w: number; h: number;
  /** Rounded only: corner radius, share of the box's shorter side (0..0.5). */ radius?: number;
  /** Soft edge, share of the box's shorter side (0..0.5); 0 is a clean edge. */ feather: number;
  /** Keep the outside of the shape instead. */ invert?: boolean;
}

export const MASK_SHAPES: readonly MaskShape[] = ['rect', 'rounded', 'ellipse'];
export const MASK_LIMITS = { feather: [0, 0.5], radius: [0, 0.5], size: [0.02, 1] } as const;
export const DEFAULT_MASK: ShapeMask = { shape: 'ellipse', x: 0.15, y: 0.1, w: 0.7, h: 0.8, feather: 0.05 };
export const DEFAULT_RADIUS = 0.15;

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const round3 = (n: number) => Math.round(n * 1000) / 1000;
const clampTo = (n: number, lo: number, hi: number) => round3(Math.min(hi, Math.max(lo, n)));

/** A clean mask, or undefined when there is none. Unknown keys are dropped, numbers clamped; the box may reach past the layer by one box. */
export function cleanMask(v: unknown): ShapeMask | undefined {
  if (!isObject(v) || !MASK_SHAPES.includes(v.shape as MaskShape)) return undefined;
  const num = (x: unknown, d: number) => (finite(x) ? x : d);
  const [lo, hi] = MASK_LIMITS.size;
  const w = clampTo(num(v.w, DEFAULT_MASK.w), lo, hi);
  const h = clampTo(num(v.h, DEFAULT_MASK.h), lo, hi);
  const out: ShapeMask = {
    shape: v.shape as MaskShape,
    x: clampTo(num(v.x, DEFAULT_MASK.x), -w, 1), y: clampTo(num(v.y, DEFAULT_MASK.y), -h, 1), w, h,
    feather: clampTo(num(v.feather, 0), MASK_LIMITS.feather[0], MASK_LIMITS.feather[1]),
  };
  if (out.shape === 'rounded') out.radius = clampTo(num(v.radius, DEFAULT_RADIUS), MASK_LIMITS.radius[0], MASK_LIMITS.radius[1]);
  if (v.invert === true) out.invert = true;
  return out;
}

/** The pixel numbers of a mask on a box `bw` by `bh` pixels. */
export interface MaskGeometry { cx: number; cy: number; a: number; b: number; r: number; f: number; shape: MaskShape; invert: boolean }

export function maskGeometry(m: ShapeMask, bw: number, bh: number): MaskGeometry {
  const s = Math.min(bw, bh);
  const a = Math.max(0.5, (m.w * bw) / 2);
  const b = Math.max(0.5, (m.h * bh) / 2);
  return {
    cx: (m.x + m.w / 2) * bw, cy: (m.y + m.h / 2) * bh, a, b,
    r: m.shape === 'rounded' ? Math.min((m.radius ?? DEFAULT_RADIUS) * s, a, b) : 0,
    f: Math.max(1, m.feather * s), shape: m.shape, invert: m.invert === true,
  };
}

/** Opacity (0..255, an integer) of pixel (px, py) of the box, the pixel's centre at (px + 0.5, py + 0.5). */
export function maskLevel(g: MaskGeometry, px: number, py: number): number {
  const dx = px + 0.5 - g.cx;
  const dy = py + 0.5 - g.cy;
  let d: number;
  if (g.shape === 'ellipse') d = (Math.hypot(dx / g.a, dy / g.b) - 1) * Math.min(g.a, g.b);
  else {
    const qx = Math.abs(dx) - g.a + g.r;
    const qy = Math.abs(dy) - g.b + g.r;
    d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - g.r;
  }
  const alpha = Math.min(1, Math.max(0, 0.5 - d / g.f));
  return Math.floor(255 * (g.invert ? 1 - alpha : alpha) + 0.5);
}

/** Every pixel's opacity for a box `bw` by `bh`, row by row. */
export function maskLevels(m: ShapeMask, bw: number, bh: number): Uint8ClampedArray {
  const g = maskGeometry(m, bw, bh);
  const out = new Uint8ClampedArray(bw * bh);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) out[y * bw + x] = maskLevel(g, x, y);
  return out;
}

const n6 = (n: number) => (Math.round(n * 1e6) / 1e6).toString();

/** `maskLevel` as an ffmpeg geq expression on a box `bw` by `bh` (X, Y the pixel; no commas outside function calls). */
export function maskExpr(m: ShapeMask, bw: number, bh: number): string {
  const g = maskGeometry(m, bw, bh);
  const dx = `(X+0.5-${n6(g.cx)})`;
  const dy = `(Y+0.5-${n6(g.cy)})`;
  let d: string;
  if (g.shape === 'ellipse') d = `(hypot(${dx}/${n6(g.a)},${dy}/${n6(g.b)})-1)*${n6(Math.min(g.a, g.b))}`;
  else {
    const qx = `(abs(${dx})-${n6(g.a - g.r)})`;
    const qy = `(abs(${dy})-${n6(g.b - g.r)})`;
    d = `(hypot(max(${qx},0),max(${qy},0))+min(max(${qx},${qy}),0)-${n6(g.r)})`;
  }
  const alpha = `clip(0.5-${d}/${n6(g.f)},0,1)`;
  return `floor(255*${g.invert ? `(1-${alpha})` : alpha}+0.5)`;
}
