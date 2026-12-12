import type { Lut } from '../edit/looks';

/**
 * The studio camera's picture settings (vfx-filters-luts-beauty): brightness, contrast and warmth, a
 * creative look (a built-in or an imported .cube, the editor's looks in lib/edit/looks.ts) with its
 * intensity, and touch up (light skin smoothing). Pure (no DOM, type-only imports), so
 * lib/video/__checks__/camera-look.check.mjs runs it in node.
 *
 * The colour settings and the look are baked into one 3D LUT here (OBS's Color Correction then its Apply LUT
 * filter, in one table), so the live shader (lib/video/gradeShader.ts) does one texture read a pixel whatever
 * is set. The maths is the editor's (picture.ts curveAt, warmth gains), so a camera graded live and a
 * recording graded in the editor with the same numbers look the same.
 *
 * Remembered per camera on this device (Riverside and Zoom keep video settings per device), keyed by the
 * camera's deviceId: a webcam and a capture card rarely want the same correction.
 */

export interface CameraLook {
  /** Midtones, -1..1. */ brightness: number;
  /** -1..1, an S-curve that never clips. */ contrast: number;
  /** Warmer (+) or cooler (-), -1..1. */ warmth: number;
  /** A built-in look id or `lut:<id>`; null = none. */ lookId: string | null;
  /** The look's intensity, 0..1. */ lookAmount: number;
  /** Touch up: skin smoothing, 0..1. */ smooth: number;
  /** Auto-framing: the crop follows the face (lib/video/liveFraming.ts). */ frame: boolean;
}

export const NEUTRAL_LOOK: CameraLook = { brightness: 0, contrast: 0, warmth: 0, lookId: null, lookAmount: 1, smooth: 0, frame: false };

/** Built-in look ids (lib/edit/looks.ts BUILTIN_LOOKS) and the imported-look id shape. */
const BUILTIN_IDS = new Set(['warm', 'cool', 'film', 'mono', 'punchy', 'soft']);
const LUT_ID = /^lut:[0-9a-f]{24}$/;
/** The baked table's size: 33 points a side, Resolve's and Premiere's usual cube. */
export const BAKE_SIZE = 33;
/** At most this many cameras are remembered; the oldest is forgotten first. */
export const MAX_REMEMBERED_CAMERAS = 12;
/** The key for a camera with no deviceId yet (the browser's default camera). */
export const DEFAULT_CAMERA_KEY = 'default';

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const round3 = (n: number) => Math.round(n * 1000) / 1000;
const num = (v: unknown, lo: number, hi: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? round3(clamp(v, lo, hi)) : fallback;

export const isLookId = (v: unknown): v is string => typeof v === 'string' && (BUILTIN_IDS.has(v) || LUT_ID.test(v));

/** A saved look read back from storage: anything damaged becomes neutral, never thrown (the camera must open). */
export function parseCameraLook(raw: unknown): CameraLook {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...NEUTRAL_LOOK };
  const r = raw as Record<string, unknown>;
  return {
    brightness: num(r.brightness, -1, 1, 0),
    contrast: num(r.contrast, -1, 1, 0),
    warmth: num(r.warmth, -1, 1, 0),
    lookId: isLookId(r.lookId) ? r.lookId : null,
    lookAmount: num(r.lookAmount, 0, 1, 1),
    smooth: num(r.smooth, 0, 1, 0),
    frame: r.frame === true,
  };
}

/** True when the colour part (sliders and look) changes nothing. */
export function colourNeutral(l: CameraLook): boolean {
  return l.brightness === 0 && l.contrast === 0 && l.warmth === 0 && (!l.lookId || l.lookAmount === 0);
}

/** True when nothing is applied at all: the camera then runs with no grading stage. */
export const lookNeutral = (l: CameraLook): boolean => colourNeutral(l) && l.smooth === 0 && !l.frame;

export const sameLook = (a: CameraLook, b: CameraLook): boolean => JSON.stringify(a) === JSON.stringify(b);

/* ---------------------------------------------------------------- per camera */

export type CameraLooks = Record<string, CameraLook>;

/** The remembered looks, keyed by camera. Damaged entries and keys are dropped; at most MAX_REMEMBERED_CAMERAS. */
export function parseCameraLooks(raw: unknown): CameraLooks {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: CameraLooks = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>).slice(-MAX_REMEMBERED_CAMERAS)) {
    if (typeof key !== 'string' || !key || key.length > 256) continue;
    out[key] = parseCameraLook(value);
  }
  return out;
}

export const cameraKeyOf = (deviceId: string | null | undefined): string => (deviceId && deviceId.length <= 256 ? deviceId : DEFAULT_CAMERA_KEY);

/** This camera's look, else the default camera's (a first visit with a new camera starts where the last left off), else neutral. */
export function lookForCamera(looks: CameraLooks | undefined, deviceId: string | null | undefined): CameraLook {
  const key = cameraKeyOf(deviceId);
  return looks?.[key] ?? looks?.[DEFAULT_CAMERA_KEY] ?? { ...NEUTRAL_LOOK };
}

/** The looks with this camera's set (moved to the newest place); a neutral one is forgotten. */
export function withCameraLook(looks: CameraLooks | undefined, deviceId: string | null | undefined, look: CameraLook): CameraLooks {
  const key = cameraKeyOf(deviceId);
  const rest = Object.entries(looks ?? {}).filter(([k]) => k !== key);
  const kept = lookNeutral(look) && key !== DEFAULT_CAMERA_KEY ? rest : [...rest, [key, parseCameraLook(look)] as const];
  return Object.fromEntries(kept.slice(-MAX_REMEMBERED_CAMERAS));
}

/* ---------------------------------------------------------------- the baked table */

const LUMA = [0.2126, 0.7152, 0.0722] as const;
const toLinear = (x: number) => (x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4));
const toSrgb = (x: number) => (x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055);

/** Warmth as gains in linear light that keep a grey's brightness (picture.ts warmth, tint 0). */
export function warmthGains(warmth: number): [number, number, number] {
  const r = Math.pow(2, 0.4 * warmth);
  const b = Math.pow(2, -0.4 * warmth);
  const k = LUMA[0] * r + LUMA[1] + LUMA[2] * b;
  return [r / k, 1 / k, b / k];
}

/** One channel through warmth, brightness and contrast (picture.ts curveAt). */
export function channelAt(x: number, gain: number, brightness: number, contrast: number): number {
  const lin = Math.min(1, toLinear(clamp(x, 0, 1)) * gain);
  const m = Math.pow(toSrgb(lin), Math.pow(2, -0.8 * brightness));
  const p = Math.pow(2, contrast);
  const y = m < 0.5 ? 0.5 * Math.pow(2 * m, p) : 1 - 0.5 * Math.pow(2 - 2 * m, p);
  return clamp(y, 0, 1);
}

/** Tetrahedral lookup (lib/edit/looks.ts lutAt), repeated here so this file stays import-free for node. */
function lutAt(lut: Lut, rgb: readonly number[]): [number, number, number] {
  const n = lut.size;
  const max = n - 1;
  const s = [clamp(rgb[0], 0, 1) * max, clamp(rgb[1], 0, 1) * max, clamp(rgb[2], 0, 1) * max];
  const p = s.map(Math.floor);
  const q = p.map((v) => Math.min(v + 1, max));
  const [dr, dg, db] = [s[0] - p[0], s[1] - p[1], s[2] - p[2]];
  const at = (r: number, g: number, b: number) => ((b * n + g) * n + r) * 3;
  let w: number[];
  let i1: number;
  let i2: number;
  if (dr > dg) {
    if (dg > db) { w = [1 - dr, dr - dg, dg - db, db]; i1 = at(q[0], p[1], p[2]); i2 = at(q[0], q[1], p[2]); }
    else if (dr > db) { w = [1 - dr, dr - db, db - dg, dg]; i1 = at(q[0], p[1], p[2]); i2 = at(q[0], p[1], q[2]); }
    else { w = [1 - db, db - dr, dr - dg, dg]; i1 = at(p[0], p[1], q[2]); i2 = at(q[0], p[1], q[2]); }
  } else if (db > dg) { w = [1 - db, db - dg, dg - dr, dr]; i1 = at(p[0], p[1], q[2]); i2 = at(p[0], q[1], q[2]); }
  else if (db > dr) { w = [1 - dg, dg - db, db - dr, dr]; i1 = at(p[0], q[1], p[2]); i2 = at(p[0], q[1], q[2]); }
  else { w = [1 - dg, dg - dr, dr - db, db]; i1 = at(p[0], q[1], p[2]); i2 = at(q[0], q[1], p[2]); }
  const c000 = at(p[0], p[1], p[2]);
  const c111 = at(q[0], q[1], q[2]);
  const d = lut.data;
  const out: [number, number, number] = [0, 0, 0];
  for (let k = 0; k < 3; k++) out[k] = w[0] * d[c000 + k] + w[1] * d[i1 + k] + w[2] * d[i2 + k] + w[3] * d[c111 + k];
  return out;
}

/** One colour (0..1 sRGB) through the whole look: colour settings first, then the look mixed by its amount. */
export function gradeColour(look: CameraLook, lookLut: Lut | null, rgb: readonly number[]): [number, number, number] {
  const g = warmthGains(look.warmth);
  const c = [0, 1, 2].map((i) => channelAt(rgb[i], g[i], look.brightness, look.contrast));
  if (!lookLut || !look.lookId || look.lookAmount <= 0) return [c[0], c[1], c[2]];
  const v = lutAt(lookLut, c);
  const a = clamp(look.lookAmount, 0, 1);
  return [0, 1, 2].map((k) => clamp(c[k] + (v[k] - c[k]) * a, 0, 1)) as [number, number, number];
}

/** The baked table the shader reads: `size`^3 RGB entries, red fastest (the .cube order). */
export function bakeLook(look: CameraLook, lookLut: Lut | null, size = BAKE_SIZE): Lut {
  const data = new Float32Array(size * size * size * 3);
  let o = 0;
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) {
    const v = gradeColour(look, lookLut, [r / (size - 1), g / (size - 1), b / (size - 1)]);
    data[o++] = v[0]; data[o++] = v[1]; data[o++] = v[2];
  }
  return { size, data };
}

/** What the grading stage is given: the baked table (null = colour unchanged), the touch-up amount and auto-framing. */
export interface CameraGrade { lut: Lut | null; smooth: number; frame: boolean }

export const NO_GRADE: CameraGrade = { lut: null, smooth: 0, frame: false };
export const gradeActive = (g: CameraGrade): boolean => !!g.lut || g.smooth > 0 || g.frame;
