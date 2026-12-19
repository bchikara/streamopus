/**
 * A person's camera background: removed and replaced by a blur of their own picture, a colour, an image
 * or the edit's canvas, found either by AI person segmentation or by a green (or blue) screen key.
 *
 * The numbers here decide the picture in both places: the editor preview draws it with WebGL
 * (components/tape/edit/background/) and the export with ffmpeg (backend services/export/backgroundFilter.ts).
 * backend/src/utils/background.ts is this file's twin (checked equal by
 * backend/src/services/export/__checks__/export-background.check.ts).
 *
 * AI: MediaPipe's selfie segmenter (Apache-2.0) on a 256x256 copy of the frame, the same model file and the
 * same CPU (XNNPACK) inference in the preview and in the export's headless Chromium, so both get the same
 * confidence. Each mask is kept as 0..255, steadied against the previous frame (`steadyMask`: small changes
 * are flicker and are damped, large ones are motion and are followed at once), stretched to the picture with
 * bilinear filtering and turned into opacity by `edgeAlpha`, a smoothstep that sits a little inside the
 * model's 50% line so no ring of the old room is left around the person.
 *
 * Green screen: ffmpeg's chromakey (the export runs it) on the picture's BT.709 colour: the distance in the
 * chroma plane to the key colour, averaged over the 3x3 neighbourhood, normalised to 0..1, then
 * (distance - similarity) / smoothness. Spill: ffmpeg's despill (green or blue), which pulls the key colour's
 * channel down to the mean of the other two by `spill`.
 */

export type BackgroundMode = 'blur' | 'color' | 'image' | 'canvas';
export interface ChromaKey { /** '#rrggbb', the screen's colour in the file. */ color: string; similarity: number; smoothness: number; spill: number }
export interface PictureBackground {
  mode: BackgroundMode;
  /** 'key' for a real green screen; absent: AI person segmentation. */ method?: 'key';
  /** Blur strength, 0.05..1 (1: a sigma of a twentieth of the tile's height). */ blur?: number;
  /** '#rrggbb' for `color`. */ color?: string;
  /** A stored image (/api/setups/assets/<file>) for `image`; absent until one is picked. */ image?: string;
  key?: ChromaKey;
}

export const BG_MODES: readonly BackgroundMode[] = ['blur', 'color', 'image', 'canvas'];
export const BG_LIMITS = { blur: [0.05, 1], similarity: [0.01, 0.6], smoothness: [0, 0.5], spill: [0, 1] } as const;
export const DEFAULT_KEY: ChromaKey = { color: '#00b140', similarity: 0.1, smoothness: 0.08, spill: 0.6 };
export const DEFAULT_BLUR = 0.5;
export const DEFAULT_COLOR = '#f6f7f8';
/** The segmenter's input, square: every frame is stretched to it (no letterbox) in both places. */
export const SEG_SIZE = 256;
/** `edgeAlpha` turns the model's confidence into opacity between these two (0..1). */
export const EDGE = { lo: 0.5, hi: 0.8 } as const;
/** Mask steadying: a change below MOTION levels (0..255) moves only part of the way, as flicker; above, at once. */
export const STEADY = { motion: 64, keep: 0.5 } as const;
/** Blur sigma as a share of the tile's height at strength 1. */
export const BLUR_SHARE = 0.05;

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const round3 = (n: number) => Math.round(n * 1000) / 1000;
const clampTo = (n: number, [lo, hi]: readonly [number, number]) => round3(Math.min(hi, Math.max(lo, n)));
const HEX = /^#[0-9a-f]{6}$/i;
const IMAGE = /^\/api\/setups\/assets\/[\w.-]{1,120}$/;

/** A clean chroma key (the camera's green screen, an added video's key), or undefined when `v` is not an object. Numbers clamped. */
export function cleanKey(v: unknown): ChromaKey | undefined {
  if (!isObject(v)) return undefined;
  return {
    color: typeof v.color === 'string' && HEX.test(v.color) ? v.color.toLowerCase() : DEFAULT_KEY.color,
    similarity: clampTo(finite(v.similarity) ? v.similarity : DEFAULT_KEY.similarity, BG_LIMITS.similarity),
    smoothness: clampTo(finite(v.smoothness) ? v.smoothness : DEFAULT_KEY.smoothness, BG_LIMITS.smoothness),
    spill: clampTo(finite(v.spill) ? v.spill : DEFAULT_KEY.spill, BG_LIMITS.spill),
  };
}

/** A clean background, or undefined when there is none (Off). Unknown keys are dropped; numbers clamped. */
export function cleanBackground(v: unknown): PictureBackground | undefined {
  if (!isObject(v) || !BG_MODES.includes(v.mode as BackgroundMode)) return undefined;
  const mode = v.mode as BackgroundMode;
  const out: PictureBackground = { mode };
  if (v.method === 'key') {
    const k = isObject(v.key) ? v.key : {};
    out.method = 'key';
    out.key = cleanKey(k) as ChromaKey;
  }
  if (mode === 'blur') out.blur = clampTo(finite(v.blur) ? v.blur : DEFAULT_BLUR, BG_LIMITS.blur);
  if (mode === 'color') out.color = typeof v.color === 'string' && HEX.test(v.color) ? v.color.toLowerCase() : DEFAULT_COLOR;
  // An image not picked yet draws the canvas colour until it is.
  if (mode === 'image' && typeof v.image === 'string' && IMAGE.test(v.image)) out.image = v.image;
  return out;
}

/** '#rrggbb' as 0..255 values. */
export function hexRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** BT.709 limited-range Y, Cb, Cr (0..255 scale, unrounded) of an RGB colour (0..255), as ffmpeg stores the picture. */
export function rgbToYuv709(r: number, g: number, b: number): [number, number, number] {
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return [16 + (y * 219) / 255, 128 + ((b - y) / 1.8556) * (224 / 255), 128 + ((r - y) / 1.5748) * (224 / 255)];
}

/** The key colour as the integer Y, U, V ffmpeg's chromakey is given (yuv=1). */
export function keyYuv(hex: string): [number, number, number] {
  const [r, g, b] = hexRgb(hex);
  return rgbToYuv709(r, g, b).map((x) => Math.max(0, Math.min(255, Math.round(x)))) as [number, number, number];
}

/** Which channel the spill is in: blue for a blue screen, green otherwise. */
export const spillType = (hex: string): 'green' | 'blue' => { const [, g, b] = hexRgb(hex); return b > g ? 'blue' : 'green'; };

/** ffmpeg chromakey's distance for one pixel: `us`/`vs` its 3x3 neighbourhood's chroma (0..255), `key` [u, v]. */
export function keyDistance(us: ArrayLike<number>, vs: ArrayLike<number>, key: [number, number]): number {
  let diff = 0;
  for (let i = 0; i < us.length; i++) {
    const du = us[i] - key[0];
    const dv = vs[i] - key[1];
    diff += Math.sqrt((du * du + dv * dv) / (255 * 255 * 2));
  }
  return diff / us.length;
}

/** Opacity (0..1) from a key distance: ffmpeg chromakey's similarity and blend (our smoothness). */
export function keyAlpha(distance: number, similarity: number, smoothness: number): number {
  if (smoothness > 0.0001) return Math.min(1, Math.max(0, (distance - similarity) / smoothness));
  return distance > similarity ? 1 : 0;
}

/** ffmpeg despill (mix 0.5, expand 0, the spill channel scaled by -amount) on one pixel, 0..1 RGB. */
export function despill(rgb: [number, number, number], amount: number, type: 'green' | 'blue'): [number, number, number] {
  const [r, g, b] = rgb;
  const map = type === 'green' ? Math.max(g - (r * 0.5 + b * 0.5), 0) : Math.max(b - (r * 0.5 + g * 0.5), 0);
  return type === 'green' ? [r, Math.max(g - map * amount, 0), b] : [r, g, Math.max(b - map * amount, 0)];
}

/** Opacity from a steadied mask value stretched to the picture (0..1 confidence). */
export function edgeAlpha(c: number): number {
  const u = Math.min(1, Math.max(0, (c - EDGE.lo) / (EDGE.hi - EDGE.lo)));
  return u * u * (3 - 2 * u);
}

/** A model confidence (0..1) as a stored mask level. */
export const level = (c: number): number => Math.round(Math.min(1, Math.max(0, c)) * 255);

/**
 * Steadies a mask against the one before it (both 0..255, SEG_SIZE squared), in place in `next`. A level that
 * moved less than STEADY.motion keeps STEADY.keep of the way it came from (flicker at the edges); one that moved
 * more is taken as it is (a hand moving), so the mask never trails a moving person. Integer maths, so the
 * preview and the export get the very same levels.
 */
export function steadyMask(prev: Uint8Array | null, next: Uint8Array): Uint8Array {
  if (!prev || prev.length !== next.length) return next;
  const keep = STEADY.keep;
  for (let i = 0; i < next.length; i++) {
    const d = next[i] - prev[i];
    if (d > -STEADY.motion && d < STEADY.motion) next[i] = prev[i] + Math.round(d * (1 - keep * (1 - Math.abs(d) / STEADY.motion)));
  }
  return next;
}

/** Blur sigma in pixels for a tile `tileH` pixels high. */
export const blurSigma = (strength: number, tileH: number): number => Math.max(0.5, strength * BLUR_SHARE * tileH);
