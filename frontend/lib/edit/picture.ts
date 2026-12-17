/**
 * A person's picture in an edit: colour (white balance, exposure, brightness,
 * contrast, saturation, temperature, tint) and framing (rotate, flip, crop,
 * zoom with a focus point), plus punch-ins: a zoom for a stretch of the edit.
 *
 * The maths here decides the picture, and the export draws it with the same
 * numbers: backend/src/utils/picture.ts is this file's twin (checked equal by
 * backend/src/services/export/__checks__/export-picture.check.ts) and
 * services/export/pictureFilter.ts turns it into ffmpeg filters.
 *
 * Colour is one curve per channel followed by one saturation matrix, both in
 * sRGB values, so the preview can draw it with an SVG filter (one table per
 * channel, one colour matrix) and the export with lutrgb + colorchannelmixer:
 * two filters that mean the same thing in both places. Gains (white balance,
 * temperature, tint, exposure) are applied in linear light inside the curve,
 * as a camera would, so a warm webcam turns neutral without the shadows
 * going green.
 */

import type { PictureBackground } from './background';
import type { ShapeMask } from './shapeMask';
import { followFocus, type FollowTrack, type SteadyStrength } from './keepInFrame';
import type { Grade, PictureEffects } from './grade';
import type { LookRef } from './looks';

export type Rotation = 90 | 180 | 270;
export interface PictureCrop { t: number; r: number; b: number; l: number }
export interface Picture {
  /** Stops, -2..2. */ exposure?: number;
  /** Midtones, -1..1. */ brightness?: number;
  /** -1..1 (an S-curve; never clips). */ contrast?: number;
  /** -1..1 (-1 is black and white). */ saturation?: number;
  /** Warmer (+) or cooler (-), -1..1. */ temperature?: number;
  /** Magenta (+) or green (-), -1..1. */ tint?: number;
  /** White balance gains in linear light, [r, g, b], from clicking something white. */ wb?: [number, number, number];
  rotate?: Rotation;
  flipH?: boolean;
  flipV?: boolean;
  /** Share of the (rotated) picture cut from each edge, 0..0.45. */ crop?: PictureCrop;
  /** 1..4: how far the picture is pushed in inside its tile. */ zoom?: number;
  /** The point kept in view when the picture is larger than its tile, 0..1 of the cropped picture. */ fx?: number;
  fy?: number;
  /** Camera only: a creative look (built-in or imported .cube) after the colour above, with its intensity (looks.ts). */ look?: LookRef;
  /** Camera only: the background removed and replaced (background.ts); absent when off. */ bg?: PictureBackground;
  /** A steadied copy of the footage is shown instead of the original (keepInFrame.ts; backend services/steady/). */ steady?: SteadyStrength;
  /** Curves, colour wheels and an HSL secondary after the look (grade.ts); absent when untouched. */ grade?: Grade;
  /** Blur, sharpen, glow and vignette on the tile (grade.ts); absent when off. */ effects?: PictureEffects;
  /** Keep in frame: the focus follows the person over time (keepInFrame.ts); a punch-in with its own focus still wins. */ follow?: FollowTrack;
  /** A shape mask on the tile (shapeMask.ts): outside it the canvas shows; absent when off. */ mask?: ShapeMask;
}
/** What a person's picture settings hold: their camera and their shared screen. */
export interface PersonPicture { camera?: Picture; screen?: Picture }
/** A zoom for a stretch of the edit, SOURCE seconds. `person`: whose picture (absent: every picture). `ease`: seconds to move in and out (0: a cut). */
export interface EditZoom { id: string; start: number; end: number; scale: number; person?: string; fx?: number; fy?: number; ease?: number }

export const LIMITS = {
  exposure: [-2, 2], brightness: [-1, 1], contrast: [-1, 1], saturation: [-1, 1], temperature: [-1, 1], tint: [-1, 1],
  wb: [0.4, 2.5], crop: [0, 0.45], zoom: [1, 4], punch: [1.05, 3], ease: [0, 2],
} as const;
export const COLOR_KEYS = ['exposure', 'brightness', 'contrast', 'saturation', 'temperature', 'tint'] as const;
export type ColorKey = (typeof COLOR_KEYS)[number];
export const MAX_ZOOMS = 200;
/** Rec. 709 luma weights (the ones CSS saturate() uses, to three places). */
export const LUMA: [number, number, number] = [0.2126, 0.7152, 0.0722];

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export function srgbToLinear(x: number): number {
  return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
}
export function linearToSrgb(x: number): number {
  return x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
}

/** Temperature and tint as gains that keep the brightness of a grey. */
function warmth(temperature: number, tint: number): [number, number, number] {
  const r = Math.pow(2, 0.4 * temperature);
  const b = Math.pow(2, -0.4 * temperature);
  const g = Math.pow(2, -0.3 * tint);
  const k = LUMA[0] * r + LUMA[1] * g + LUMA[2] * b;
  return [r / k, g / k, b / k];
}

/** Per-channel gains in linear light: white balance, temperature and tint, exposure. */
export function gainsOf(p: Picture): [number, number, number] {
  const wb = p.wb ?? [1, 1, 1];
  const w = warmth(p.temperature ?? 0, p.tint ?? 0);
  const e = Math.pow(2, p.exposure ?? 0);
  return [wb[0] * w[0] * e, wb[1] * w[1] * e, wb[2] * w[2] * e];
}

/** The midtone power for brightness, and the S-curve power for contrast. */
export const brightnessPower = (b: number) => Math.pow(2, -0.8 * b);
export const contrastPower = (c: number) => Math.pow(2, c);

/** One channel's curve, sRGB value in, sRGB value out (0..1). `gain` is that channel's gainsOf. */
export function curveAt(x: number, gain: number, brightness: number, contrast: number): number {
  const lin = Math.min(1, srgbToLinear(clamp(x, 0, 1)) * gain);
  const m = Math.pow(linearToSrgb(lin), brightnessPower(brightness));
  const p = contrastPower(contrast);
  const y = m < 0.5 ? 0.5 * Math.pow(2 * m, p) : 1 - 0.5 * Math.pow(2 - 2 * m, p);
  return clamp(y, 0, 1);
}

/** The saturation matrix (3x3, row-major), applied after the curves. */
export function saturationMatrix(saturation: number): number[] {
  const s = 1 + saturation;
  const out: number[] = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out.push((1 - s) * LUMA[c] + (r === c ? s : 0));
  return out;
}

/** True when the colour settings change nothing. */
export function colorNeutral(p: Picture | undefined): boolean {
  if (!p) return true;
  return COLOR_KEYS.every((k) => !p[k]) && (!p.wb || p.wb.every((g) => g === 1));
}

/** The three curves sampled at `n` evenly spaced values (the preview's SVG tables). */
export function colorTables(p: Picture, n = 256): [number[], number[], number[]] {
  const g = gainsOf(p);
  const b = p.brightness ?? 0;
  const c = p.contrast ?? 0;
  const one = (ch: number) => Array.from({ length: n }, (_, i) => curveAt(i / (n - 1), g[ch], b, c));
  return [one(0), one(1), one(2)];
}

/** The whole colour pipeline on one pixel (0..1 sRGB), as the preview and the export draw it. */
export function applyColor(p: Picture, rgb: [number, number, number]): [number, number, number] {
  const g = gainsOf(p);
  const b = p.brightness ?? 0;
  const c = p.contrast ?? 0;
  const v = [0, 1, 2].map((ch) => curveAt(rgb[ch], g[ch], b, c));
  const m = saturationMatrix(p.saturation ?? 0);
  return [0, 1, 2].map((r) => clamp(m[r * 3] * v[0] + m[r * 3 + 1] * v[1] + m[r * 3 + 2] * v[2], 0, 1)) as [number, number, number];
}

/** White balance gains that make `rgb` (0..1 sRGB, the colour clicked) a neutral grey of the same brightness. */
export function whiteBalanceFrom(rgb: [number, number, number]): [number, number, number] | null {
  const lin = rgb.map(srgbToLinear);
  if (lin.some((v) => v < 0.01)) return null;
  const y = LUMA[0] * lin[0] + LUMA[1] * lin[1] + LUMA[2] * lin[2];
  const [lo, hi] = LIMITS.wb;
  return lin.map((v) => Math.round(clamp(y / v, lo, hi) * 1000) / 1000) as [number, number, number];
}

/* ------------------------------------------------------------------ framing */

export type Fit = 'cover' | 'contain';
export interface Size { w: number; h: number }
/**
 * Where the rotated picture sits inside a tile, in tile pixels: `left`/`top` of the whole rotated
 * picture (negative when it overhangs) and its displayed size. `crop` is the visible part of the
 * rotated picture in its own pixels (what the export's crop filter takes), `scale` the factor
 * from rotated-picture pixels to tile pixels.
 */
export interface Placement { left: number; top: number; width: number; height: number; scale: number; crop: { x: number; y: number; w: number; h: number } }

/** The picture's size once rotated. */
export function orientedSize(p: Picture | undefined, src: Size): Size {
  return p?.rotate === 90 || p?.rotate === 270 ? { w: src.h, h: src.w } : src;
}

/** The crop as fractions that leave something: each pair of opposite edges keeps at least a tenth. */
export function cropOf(p: Picture | undefined): PictureCrop {
  const c = p?.crop ?? { t: 0, r: 0, b: 0, l: 0 };
  return { t: c.t, r: c.r, b: c.b, l: c.l };
}

/**
 * The tile's view of a picture: cropped, then scaled to fill (cover) or fit (contain) the tile,
 * times `zoom`, with the focus point kept in view (as near the middle as the edges allow). The
 * export's filter chain makes exactly this window (pictureFilter.ts).
 */
export function placement(p: Picture | undefined, src: Size, tile: Size, fit: Fit, zoom: number, focus: { fx: number; fy: number }): Placement {
  const o = orientedSize(p, src);
  const c = cropOf(p);
  const rw = o.w * (1 - c.l - c.r);
  const rh = o.h * (1 - c.t - c.b);
  const k = (fit === 'cover' ? Math.max(tile.w / rw, tile.h / rh) : Math.min(tile.w / rw, tile.h / rh)) * zoom;
  const sw = rw * k;
  const sh = rh * k;
  // Inside the scaled cropped picture: the window's corner (centred when the picture is narrower than the tile).
  const ox = sw <= tile.w ? -(tile.w - sw) / 2 : clamp(focus.fx * sw - tile.w / 2, 0, sw - tile.w);
  const oy = sh <= tile.h ? -(tile.h - sh) / 2 : clamp(focus.fy * sh - tile.h / 2, 0, sh - tile.h);
  const left = -(o.w * c.l * k + ox);
  const top = -(o.h * c.t * k + oy);
  const vis = { x: Math.max(0, ox) / k + o.w * c.l, y: Math.max(0, oy) / k + o.h * c.t, w: Math.min(sw, tile.w) / k, h: Math.min(sh, tile.h) / k };
  return { left, top, width: o.w * k, height: o.h * k, scale: k, crop: vis };
}

/** True when the framing settings change nothing. */
export function framingNeutral(p: Picture | undefined): boolean {
  if (!p) return true;
  const c = p.crop;
  return !p.rotate && !p.flipH && !p.flipV && (!c || (!c.t && !c.r && !c.b && !c.l)) && (!p.zoom || p.zoom === 1) && (p.fx ?? 0.5) === 0.5 && (p.fy ?? 0.5) === 0.5 && !p.follow?.keys.length;
}

/* --------------------------------------------------------------- punch-ins */

/** Smooth start and stop (smoothstep). */
export const ease01 = (u: number) => { const v = clamp(u, 0, 1); return v * v * (3 - 2 * v); };

/** How long a punch-in takes to move in (and out): its own ease, at most half its length. */
export const easeOf = (z: Pick<EditZoom, 'start' | 'end' | 'ease'>) => Math.min(z.ease ?? 0, (z.end - z.start) / 2);

/** 0..1: how far a punch-in is in at a source time (0 outside it). */
export function punchAmount(z: Pick<EditZoom, 'start' | 'end' | 'ease'>, t: number): number {
  if (t < z.start - 1e-6 || t >= z.end - 1e-6) return 0;
  const e = easeOf(z);
  if (e <= 0) return 1;
  return ease01(Math.min((t - z.start) / e, (z.end - t) / e));
}

/** The punch-in that applies to a person's picture at a source time: the one pushed in furthest. */
export function punchAt(zooms: ReadonlyArray<EditZoom> | undefined, person: string, t: number): { z: EditZoom; amount: number } | null {
  let best: { z: EditZoom; amount: number } | null = null;
  for (const z of zooms ?? []) {
    if (z.person && z.person !== person) continue;
    const amount = punchAmount(z, t);
    if (amount > 0 && (!best || (z.scale - 1) * amount > (best.z.scale - 1) * best.amount)) best = { z, amount };
  }
  return best;
}

/**
 * A picture's zoom and focus at a source time, with any punch-in on top of its own framing. `local`: the same
 * moment in seconds of the person's own file (`t` less where their source starts), for Keep in frame.
 */
export function viewAt(p: Picture | undefined, zooms: ReadonlyArray<EditZoom> | undefined, person: string, t: number, local: number = t): { zoom: number; fx: number; fy: number } {
  const follow = followFocus(p, local);
  const own = { zoom: p?.zoom ?? 1, fx: follow?.fx ?? p?.fx ?? 0.5, fy: follow?.fy ?? p?.fy ?? 0.5 };
  const hit = punchAt(zooms, person, t);
  if (!hit) return own;
  const a = hit.amount;
  return {
    zoom: own.zoom * (1 + (hit.z.scale - 1) * a),
    fx: own.fx + ((hit.z.fx ?? own.fx) - own.fx) * a,
    fy: own.fy + ((hit.z.fy ?? own.fy) - own.fy) * a,
  };
}
