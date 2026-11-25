/**
 * The grading tools on a person's picture, after the basic colour and the look (picture.ts, looks.ts): curves,
 * colour wheels, an HSL secondary, and the picture effects (blur, sharpen, glow, vignette). The order is
 * Premiere's Lumetri panel (Creative, Curves, Color Wheels, HSL Secondary, Vignette) with Resolve's wheel model
 * (Lift, Gamma, Gain, each a colour offset and a level).
 *
 * Both sides draw from this file: backend/src/utils/grade.ts is its twin (the same code; checked equal by
 * backend services/export/__checks__/export-grade.check.ts) and services/export/gradeFilter.ts writes it as
 * ffmpeg filters. Everything here is chosen so the two draw the same pixels:
 * - Curves are ffmpeg's `curves` filter (natural cubic spline through the points). `curveTable` is that
 *   filter's own sum on 8-bit levels, with its truncation; the points are written with x just past a level
 *   (`knotsOf`) so ffmpeg's integer step lands on the level the user chose. Master runs after the channel curve.
 * - Wheels are one curve per channel (lutrgb), `wheelAt`.
 * - The HSL secondary is not per channel, so it is baked into a 3D LUT (`secondaryLut`) that the export applies
 *   with lut3d and the preview with the same tetrahedral read the looks use. ffmpeg's huesaturation was the first
 *   choice but it only knows six fixed hue sectors, so a picked hue range with a soft edge cannot be said with it.
 * - Effects work on the tile's pixels (sizes are shares of the tile height, so the preview at any size and the
 *   export at 720p or 4K look alike): `effectPlan` gives the numbers, `applyEffects` is the reference the preview
 *   shader follows (true Gaussian) and that the check measures ffmpeg's gblur, blend and vignette against.
 */

import { lutAt, lutFrom, type Lut } from './looks';

export interface Wheel { /** Hue of the offset, degrees. */ h: number; /** How much colour, 0..1. */ a: number; /** Darker or brighter, -1..1. */ l: number }
export type CurvePoint = [number, number];
export type CurveChannel = 'm' | 'r' | 'g' | 'b';
export type Curves = Partial<Record<CurveChannel, CurvePoint[]>>;
/** HSL secondary: the hue range picked (`hue` its middle, `width` all of it, `soft` the fall-off each side, degrees) and its shifts. */
export interface Secondary { hue: number; width: number; soft: number; /** Hue shift, degrees. */ dh: number; /** Saturation, -1..1. */ ds: number; /** Lightness, -1..1. */ dl: number }
export interface Grade { lift?: Wheel; gamma?: Wheel; gain?: Wheel; curves?: Curves; hsl?: Secondary }
/** Each 0..1; absent is off. */
export interface PictureEffects { blur?: number; sharpen?: number; glow?: number; vignette?: number }

export const WHEELS = ['lift', 'gamma', 'gain'] as const;
export type WheelKey = (typeof WHEELS)[number];
export const CURVE_CHANNELS: readonly CurveChannel[] = ['m', 'r', 'g', 'b'];
export const EFFECT_KEYS = ['blur', 'sharpen', 'glow', 'vignette'] as const;
export type EffectKey = (typeof EFFECT_KEYS)[number];
export const MAX_CURVE_POINTS = 12;
export const SECONDARY_LIMITS = { hue: [0, 360], width: [4, 180], soft: [0, 90], dh: [-180, 180], ds: [-1, 1], dl: [-1, 1] } as const;
/** The qualifier a new HSL secondary starts from: skin and warm tones (Lumetri's and Resolve's usual first pick). */
export const DEFAULT_SECONDARY: Secondary = { hue: 25, width: 40, soft: 20, dh: 0, ds: 0, dl: 0 };
/** The LUT size the secondary is baked at (the looks' own size). */
export const SECONDARY_SIZE = 33;

type RGB = [number, number, number];
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const round3 = (n: number) => Math.round(n * 1000) / 1000;

/* ------------------------------------------------------------------ wheels */

/** Each channel's share of a wheel's colour: the offset's hue against red, green and blue at 0, 120 and 240 degrees. */
export function wheelChannels(w: Wheel | undefined): RGB {
  if (!w) return [0, 0, 0];
  return [0, 120, 240].map((phi) => w.l + w.a * Math.cos(((w.h - phi) * Math.PI) / 180)) as RGB;
}

/** Per channel: the lift (added to the shadows), gain (multiplies) and power (the midtones), from the three wheels. */
export function wheelParams(g: Grade | undefined): { lift: RGB; gain: RGB; power: RGB } {
  const l = wheelChannels(g?.lift);
  const m = wheelChannels(g?.gamma);
  const k = wheelChannels(g?.gain);
  return {
    lift: l.map((v) => 0.15 * v) as RGB,
    gain: k.map((v) => Math.pow(2, 0.5 * v)) as RGB,
    power: m.map((v) => Math.pow(2, -0.5 * v)) as RGB,
  };
}

/** One channel through the wheels, 0..1 in and out: (x + lift (1 - x)) gain, to the power. */
export function wheelAt(x: number, lift: number, gain: number, power: number): number {
  return Math.pow(clamp((x + lift * (1 - x)) * gain, 0, 1), power);
}

export const wheelNeutral = (w: Wheel | undefined): boolean => !w || (w.l === 0 && w.a === 0);

/* ------------------------------------------------------------------ curves */

/**
 * The points as written to ffmpeg: x on a level, nudged a quarter level up (ffmpeg truncates x times 255 to find
 * the level; a bare k/255 can land on k - 1), the ends exactly 0 and 1. Two points on one level keep the last.
 */
export function knotsOf(points: ReadonlyArray<CurvePoint>): CurvePoint[] {
  const byLevel = new Map<number, number>();
  for (const [x, y] of points) byLevel.set(Math.round(clamp(x, 0, 1) * 255), clamp(y, 0, 1));
  return [...byLevel.entries()].sort((a, b) => a[0] - b[0]).map(([k, y]) => [k === 0 ? 0 : k === 255 ? 1 : Number(((k + 0.25) / 255).toFixed(8)), Number(y.toFixed(6))]);
}

/** The points as ffmpeg's curves option text. */
export const curveText = (points: ReadonlyArray<CurvePoint>): string => knotsOf(points).map(([x, y]) => `${x}/${y}`).join(' ');

/** Natural spline second derivatives through the knots (ffmpeg's tridiagonal solve, step for step). */
function splineMoments(k: ReadonlyArray<CurvePoint>, h: number[]): number[] {
  const n = k.length;
  const r = new Array<number>(n).fill(0);
  for (let i = 1; i < n - 1; i++) r[i] = 6 * ((k[i + 1][1] - k[i][1]) / h[i] - (k[i][1] - k[i - 1][1]) / h[i - 1]);
  const m = Array.from({ length: n }, () => [0, 0, 0]);
  m[0][1] = 1;
  m[n - 1][1] = 1;
  for (let i = 1; i < n - 1; i++) { m[i][0] = h[i - 1]; m[i][1] = 2 * (h[i - 1] + h[i]); m[i][2] = h[i]; }
  for (let i = 1; i < n; i++) {
    const den = m[i][1] - m[i][0] * m[i - 1][2];
    const f = den ? 1 / den : 1;
    m[i][2] *= f;
    r[i] = (r[i] - m[i][0] * r[i - 1]) * f;
  }
  for (let i = n - 2; i >= 0; i--) r[i] = r[i] - m[i][2] * r[i + 1];
  return r;
}

/** A curve as ffmpeg's curves filter computes it on 8-bit levels (0..255 in, 0..255 out); identity without points. */
export function curveTable(points: ReadonlyArray<CurvePoint> | undefined): number[] {
  const k = points ? knotsOf(points) : [];
  const out = Array.from({ length: 256 }, (_, i) => i);
  if (k.length === 0) return out;
  const level = (v: number) => clamp(Math.trunc(v * 255), 0, 255);
  if (k.length === 1) return out.map(() => level(k[0][1]));
  const n = k.length;
  const h = k.slice(1).map((p, i) => p[0] - k[i][0]);
  const r = splineMoments(k, h);
  for (let i = 0; i < Math.trunc(k[0][0] * 255); i++) out[i] = level(k[0][1]);
  for (let i = 0; i < n - 1; i++) {
    const [, yc] = k[i];
    const yn = k[i + 1][1];
    const b = (yn - yc) / h[i] - (h[i] * r[i]) / 2 - (h[i] * (r[i + 1] - r[i])) / 6;
    const c = r[i] / 2;
    const d = (r[i + 1] - r[i]) / (6 * h[i]);
    const xs = Math.trunc(k[i][0] * 255);
    const xe = Math.trunc(k[i + 1][0] * 255);
    for (let x = xs; x <= xe; x++) { const u = (x - xs) / 255; out[x] = level(yc + b * u + c * u * u + d * u * u * u); }
  }
  for (let i = Math.trunc(k[n - 1][0] * 255); i < 256; i++) out[i] = level(k[n - 1][1]);
  return out;
}

/** True when a channel's points draw the straight line. */
export function curveIsLine(points: ReadonlyArray<CurvePoint> | undefined): boolean {
  if (!points || points.length === 0) return true;
  return curveTable(points).every((v, i) => v === i);
}

/** True when curves and wheels change nothing (the per-channel part of the grade). */
export function channelsNeutral(g: Grade | undefined): boolean {
  if (!g) return true;
  return WHEELS.every((k) => wheelNeutral(g[k])) && CURVE_CHANNELS.every((c) => curveIsLine(g.curves?.[c]));
}

/**
 * The per-channel grade as three 8-bit tables, exactly the export's chain on levels: each channel's curve, then the
 * master curve (ffmpeg curves), then the wheels (lutrgb, rounded).
 */
export function gradeTables(g: Grade | undefined): [number[], number[], number[]] {
  const master = curveTable(g?.curves?.m);
  const w = wheelParams(g);
  const wheels = !WHEELS.every((k) => wheelNeutral(g?.[k]));
  return (['r', 'g', 'b'] as const).map((c, ch) => {
    const own = curveTable(g?.curves?.[c]);
    return own.map((v) => {
      const m = g?.curves?.m ? master[v] : v;
      return wheels ? Math.floor(clamp(wheelAt(m / 255, w.lift[ch], w.gain[ch], w.power[ch]), 0, 1) * 255 + 0.5) : m;
    });
  }) as [number[], number[], number[]];
}

/* ------------------------------------------------------------- HSL secondary */

function rgbToHsl([r, g, b]: RGB): RGB {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d <= 1e-9) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1) || 1);
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  return [h < 0 ? h + 360 : h, clamp(s, 0, 1), l];
}

function hslToRgb([h, s, l]: RGB): RGB {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  const [r, g, b] = hp < 1 ? [c, x, 0] : hp < 2 ? [x, c, 0] : hp < 3 ? [0, c, x] : hp < 4 ? [0, x, c] : hp < 5 ? [x, 0, c] : [c, 0, x];
  const m = l - c / 2;
  return [clamp(r + m, 0, 1), clamp(g + m, 0, 1), clamp(b + m, 0, 1)];
}

const smooth = (u: number) => { const v = clamp(u, 0, 1); return v * v * (3 - 2 * v); };

/** How much the secondary takes a colour, 0..1: inside the hue range, with a soft edge, and greys left alone. */
export function secondaryWeight(s: Secondary, hue: number, sat: number): number {
  const dist = Math.abs((((hue - s.hue) % 360) + 540) % 360 - 180);
  const half = s.width / 2;
  const inRange = dist <= half ? 1 : s.soft > 0 ? smooth(1 - (dist - half) / s.soft) : 0;
  return inRange * smooth((sat - 0.04) / 0.12);
}

/** The secondary on one colour (0..1 RGB). */
export function secondaryAt(s: Secondary, rgb: RGB): RGB {
  const [h, sat, l] = rgbToHsl(rgb);
  const w = secondaryWeight(s, h, sat);
  if (w <= 0) return [...rgb] as RGB;
  return hslToRgb([h + s.dh * w, clamp(sat * (1 + s.ds * w), 0, 1), clamp(l + 0.5 * s.dl * w, 0, 1)]);
}

export const secondaryNeutral = (s: Secondary | undefined): boolean => !s || (s.dh === 0 && s.ds === 0 && s.dl === 0);

/** The secondary baked as the LUT both sides read (export: lut3d tetrahedral; preview: the compositor's look read). */
export function secondaryLut(s: Secondary, size = SECONDARY_SIZE): Lut {
  return lutFrom(size, (c) => secondaryAt(s, c));
}

/** True when the grade changes nothing. */
export const gradeNeutral = (g: Grade | undefined): boolean => channelsNeutral(g) && secondaryNeutral(g?.hsl);

/** The whole grade on one colour (0..1), on 8-bit levels as the export runs it (the secondary's LUT given when set). */
export function applyGrade(g: Grade | undefined, rgb: RGB, lut: Lut | null = g?.hsl && !secondaryNeutral(g.hsl) ? secondaryLut(g.hsl) : null): RGB {
  const t = gradeTables(g);
  const v = rgb.map((c, ch) => t[ch][Math.round(clamp(c, 0, 1) * 255)] / 255) as RGB;
  return lut ? lutAt(lut, v) : v;
}

/* ----------------------------------------------------------------- effects */

export interface EffectPlan {
  blur?: { sigma: number };
  sharpen?: { sigma: number; amount: number };
  glow?: { sigma: number; opacity: number };
  vignette?: { angle: number };
}

/** The effects' numbers for a tile `h` pixels high. */
export function effectPlan(fx: PictureEffects | undefined, h: number): EffectPlan {
  const out: EffectPlan = {};
  if (!fx) return out;
  if (fx.blur) out.blur = { sigma: Math.max(0.3, fx.blur * 0.015 * h) };
  if (fx.sharpen) out.sharpen = { sigma: Math.max(0.6, 0.0015 * h), amount: 1.5 * fx.sharpen };
  if (fx.glow) out.glow = { sigma: Math.max(1, 0.02 * h), opacity: 0.8 * fx.glow };
  if (fx.vignette) out.vignette = { angle: (fx.vignette * Math.PI) / 2 };
  return out;
}

export const effectsNeutral = (fx: PictureEffects | undefined): boolean => !fx || EFFECT_KEYS.every((k) => !fx[k]);

/** A normalised Gaussian kernel, radius three sigma (at least one tap each side). */
export function gaussianKernel(sigma: number): number[] {
  const r = Math.max(1, Math.ceil(3 * sigma));
  const k = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * sigma * sigma)));
  const sum = k.reduce((a, b) => a + b, 0);
  return k.map((v) => v / sum);
}

/** One plane blurred by a Gaussian, edges held (planar, row-major, `w` x `h`). */
export function blurPlane(p: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const k = gaussianKernel(sigma);
  const r = (k.length - 1) / 2;
  const tmp = new Float32Array(p.length);
  const out = new Float32Array(p.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let a = 0;
    for (let i = -r; i <= r; i++) a += k[i + r] * p[y * w + clamp(x + i, 0, w - 1)];
    tmp[y * w + x] = a;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let a = 0;
    for (let i = -r; i <= r; i++) a += k[i + r] * tmp[clamp(y + i, 0, h - 1) * w + x];
    out[y * w + x] = a;
  }
  return out;
}

/** ffmpeg vignette's natural factor at a pixel (forward mode, centre, aspect 1): cos(angle d)^4, d the share of the half-diagonal. */
export function vignetteFactor(x: number, y: number, w: number, h: number, angle: number): number {
  const dx = Math.trunc(x - w / 2);
  const dy = Math.trunc(y - h / 2);
  const d = Math.hypot(dx, dy) / Math.hypot(w / 2, h / 2);
  if (d > 1) return 0;
  const c = Math.cos(angle * d);
  return c * c * c * c;
}

/**
 * The effects on three planes of 0..255 values, in order (blur, sharpen, glow, vignette), each step back on whole
 * levels as ffmpeg's 8-bit filters leave it. Sharpen is an unsharp mask (the picture plus `amount` times what the blur
 * took away); glow lays a blurred copy over the picture in screen mode at `opacity`.
 */
export function applyEffects(planes: [Float32Array, Float32Array, Float32Array], w: number, h: number, plan: EffectPlan): [Float32Array, Float32Array, Float32Array] {
  const level = (v: number) => clamp(Math.round(v), 0, 255);
  return planes.map((src) => {
    let p = src;
    if (plan.blur) p = blurPlane(p, w, h, plan.blur.sigma).map(level);
    if (plan.sharpen) { const b = blurPlane(p, w, h, plan.sharpen.sigma); const a = plan.sharpen.amount; p = p.map((v, i) => level(v + a * (v - b[i]))); }
    if (plan.glow) { const b = blurPlane(p, w, h, plan.glow.sigma); const o = plan.glow.opacity; p = p.map((v, i) => level(v + (255 - ((255 - v) * (255 - b[i])) / 255 - v) * o)); }
    if (plan.vignette) { const ang = plan.vignette.angle; p = p.map((v, i) => Math.trunc(v * vignetteFactor(i % w, Math.floor(i / w), w, h, ang))); }
    return p;
  }) as [Float32Array, Float32Array, Float32Array];
}

/* ----------------------------------------------------------------- cleaning */

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown, lo: number, hi: number): number => (typeof v === 'number' && Number.isFinite(v) ? round3(clamp(v, lo, hi)) : 0);

/** A hue in 0..360 (a turn and a bit is a bit). */
const hueOf = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? round3((((v % 360) + 360) % 360)) % 360 : 0);

function cleanWheel(v: unknown): Wheel | undefined {
  if (!isObject(v)) return undefined;
  const w: Wheel = { h: hueOf(v.h), a: num(v.a, 0, 1), l: num(v.l, -1, 1) };
  return wheelNeutral(w) ? undefined : w;
}

function cleanCurve(v: unknown): CurvePoint[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const pts = v.filter((p): p is [number, number] => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === 'number' && Number.isFinite(n)))
    .slice(0, MAX_CURVE_POINTS).map(([x, y]) => [round3(clamp(x, 0, 1)), round3(clamp(y, 0, 1))] as CurvePoint);
  const byLevel = new Map<number, CurvePoint>();
  for (const p of pts) byLevel.set(Math.round(p[0] * 255), p);
  const out = [...byLevel.values()].sort((a, b) => a[0] - b[0]);
  return out.length >= 2 && !curveIsLine(out) ? out : undefined;
}

function cleanSecondary(v: unknown): Secondary | undefined {
  if (!isObject(v)) return undefined;
  const L = SECONDARY_LIMITS;
  const s: Secondary = { hue: hueOf(v.hue), width: num(v.width ?? DEFAULT_SECONDARY.width, L.width[0], L.width[1]), soft: num(v.soft, L.soft[0], L.soft[1]), dh: num(v.dh, L.dh[0], L.dh[1]), ds: num(v.ds, L.ds[0], L.ds[1]), dl: num(v.dl, L.dl[0], L.dl[1]) };
  return secondaryNeutral(s) ? undefined : s;
}

/** A clean grade, or undefined when it changes nothing (so an untouched edit is stored, and hashed, as before). */
export function cleanGrade(v: unknown): Grade | undefined {
  if (!isObject(v)) return undefined;
  const g: Grade = {};
  for (const k of WHEELS) { const w = cleanWheel(v[k]); if (w) g[k] = w; }
  if (isObject(v.curves)) {
    const curves: Curves = {};
    for (const c of CURVE_CHANNELS) { const p = cleanCurve((v.curves as Raw)[c]); if (p) curves[c] = p; }
    if (Object.keys(curves).length) g.curves = curves;
  }
  const hsl = cleanSecondary(v.hsl);
  if (hsl) g.hsl = hsl;
  return Object.keys(g).length ? g : undefined;
}

/** Clean effects, or undefined when all are off. */
export function cleanEffects(v: unknown): PictureEffects | undefined {
  if (!isObject(v)) return undefined;
  const out: PictureEffects = {};
  for (const k of EFFECT_KEYS) { const x = num(v[k], 0, 1); if (x > 0) out[k] = x; }
  return Object.keys(out).length ? out : undefined;
}
