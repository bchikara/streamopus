/**
 * The export's twin of frontend/lib/edit/keepInFrame.ts (Keep in frame and steady picture): the code
 * below this header is the same, checked by services/export/__checks__/export-steady-reframe.check.ts.
 * services/export/pictureFilter.ts writes `keysAt` as an ffmpeg expression; services/subject/ makes the samples.
 *
 * The server finds where the person is in their camera a few times a second (faces, or what moves
 * when no face is found; backend services/subject/). `followKeys` turns those samples into a few
 * keyframes of the picture's focus point, the way a camera operator would: the frame holds still
 * while the person stays near the middle of what is shown, and glides (smoothstep) to them when they
 * really move, starting as they start (the samples are known ahead, so there is no lag). Two people
 * who both fit in the frame are framed together; otherwise the main one (the largest face, kept
 * from sample to sample) is followed. The keyframes are stored in the edit (`Picture.follow`), so
 * the preview and the export read the same numbers (picture.ts viewAt; the export's pictureFilter.ts
 * writes the same curve as an ffmpeg expression).
 *
 * Research (Premiere Auto Reframe's Slower/Default/Faster motion, CapCut's Auto reframe, OpusClip
 * ReframeAnything, Riverside Magic Clips): users complain about a frame that jitters with every
 * head movement, lags behind, or cuts off a second person; Premiere's advice for talking heads is
 * its slowest setting, which gives "an almost static" frame with few keyframes. 'calm' is that
 * default; 'active' follows someone who walks around.
 */

import type { Picture } from './picture';

export type FollowMode = 'calm' | 'active';
export type SteadyStrength = 'light' | 'strong';
/** [SOURCE seconds of the person's own file, x, y], x and y 0..1 of the camera's picture as recorded (after its own rotation). */
export type FollowKey = [number, number, number];
export interface FollowTrack { mode: FollowMode; keys: FollowKey[] }
/** One look at the camera: faces [cx, cy, w, h] (0..1), and the middle of what moves [x, y] when anything does. */
export interface SubjectSample { t: number; faces: Array<[number, number, number, number]>; motion?: [number, number] }

export const FOLLOW_MODES: readonly FollowMode[] = ['calm', 'active'];
export const STEADY_STRENGTHS: readonly SteadyStrength[] = ['light', 'strong'];
export const MAX_FOLLOW_KEYS = 4000;
/** How much of the camera's width a 9:16 frame of a 16:9 camera shows (the narrowest common case). */
export const DEFAULT_WINDOW = 0.316;

interface ModeRule {
  /** Half the still zone, as a share of what the frame shows. */ dead: number;
  /** How long the person must be out of it before the frame moves, seconds. */ dwell: number;
  /** The shortest glide, seconds. */ glide: number;
  /** The fastest glide, picture widths per second. */ speed: number;
  /** Samples in the median that drops one-off detections. */ median: number;
}
export const MODE_RULES: Record<FollowMode, ModeRule> = {
  calm: { dead: 0.18, dwell: 0.9, glide: 0.8, speed: 0.35, median: 5 },
  active: { dead: 0.08, dwell: 0.3, glide: 0.4, speed: 0.9, median: 3 },
};

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const r3 = (n: number) => Math.round(n * 1000) / 1000;
export const isFollowMode = (v: unknown): v is FollowMode => v === 'calm' || v === 'active';
export const isSteady = (v: unknown): v is SteadyStrength => v === 'light' || v === 'strong';

/* ------------------------------------------------------------ evaluation */

/** Smooth start and stop between two keyframes (smoothstep), the same curve the export writes. */
const ease = (u: number) => { const v = clamp01(u); return v * v * (3 - 2 * v); };

/** A recorded point as the focus of the picture as framed: turned, flipped, then inside its own crop (picture.ts placement). */
export function toFocus(p: Picture | undefined, x: number, y: number): [number, number] {
  let a = x;
  let b = y;
  if (p?.rotate === 90) { a = 1 - y; b = x; } else if (p?.rotate === 270) { a = y; b = 1 - x; } else if (p?.rotate === 180) { a = 1 - x; b = 1 - y; }
  if (p?.flipH) a = 1 - a;
  if (p?.flipV) b = 1 - b;
  const c = p?.crop ?? { t: 0, r: 0, b: 0, l: 0 };
  return [r3(clamp01((a - c.l) / Math.max(0.1, 1 - c.l - c.r))), r3(clamp01((b - c.t) / Math.max(0.1, 1 - c.t - c.b)))];
}

/** The keyframes as focus points of this picture (what the preview and the export interpolate). */
export function focusKeys(p: Picture | undefined): FollowKey[] {
  return (p?.follow?.keys ?? []).map(([t, x, y]) => [t, ...toFocus(p, x, y)] as FollowKey);
}

/** The index of the last key at or before `t` (-1 before the first). */
export function keyBefore(keys: ReadonlyArray<FollowKey>, t: number): number {
  let lo = 0;
  let hi = keys.length - 1;
  if (hi < 0 || t < keys[0][0]) return -1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (keys[mid][0] <= t) lo = mid; else hi = mid - 1; }
  return lo;
}

/** Focus at a time: held before the first key and after the last, smoothstep between two. */
export function keysAt(keys: ReadonlyArray<FollowKey>, t: number): { fx: number; fy: number } | null {
  if (keys.length === 0) return null;
  const i = keyBefore(keys, t);
  if (i < 0) return { fx: keys[0][1], fy: keys[0][2] };
  if (i >= keys.length - 1) return { fx: keys[i][1], fy: keys[i][2] };
  const [t0, x0, y0] = keys[i];
  const [t1, x1, y1] = keys[i + 1];
  const u = t1 > t0 ? ease((t - t0) / (t1 - t0)) : 1;
  return { fx: x0 + (x1 - x0) * u, fy: y0 + (y1 - y0) * u };
}

/** Where Keep in frame puts this picture's focus at `local` seconds of its own file; null when it is off. */
export function followFocus(p: Picture | undefined, local: number): { fx: number; fy: number } | null {
  return p?.follow?.keys.length ? keysAt(focusKeys(p), local) : null;
}

/* ------------------------------------------------------------ the keyframes */

/** The point to frame in one sample: everyone when they fit, else the main face (continuing from `prev`); null when nobody is seen. */
function targetOf(s: SubjectSample, prev: [number, number] | null, window: number, useMotion: boolean): [number, number] | null {
  const faces = s.faces.filter((f) => f[2] >= 0.015);
  if (faces.length === 0) return useMotion && s.motion ? [s.motion[0], s.motion[1]] : null;
  const left = Math.min(...faces.map((f) => f[0] - f[2] / 2));
  const right = Math.max(...faces.map((f) => f[0] + f[2] / 2));
  const largest = faces.reduce((a, b) => (b[2] * b[3] > a[2] * a[3] ? b : a));
  const near = prev ? faces.reduce((a, b) => (Math.hypot(b[0] - prev[0], b[1] - prev[1]) < Math.hypot(a[0] - prev[0], a[1] - prev[1]) ? b : a)) : largest;
  const main = near[2] * near[3] >= 0.5 * largest[2] * largest[3] ? near : largest;
  // Framed a little below the face, so the head sits in the upper part of a frame that crops height.
  const y = clamp01(main[1] + 0.5 * main[3]);
  if (faces.length > 1 && right - left <= window * 0.85) return [(left + right) / 2, y];
  return [main[0], y];
}

/** Each sample's point, gaps filled by holding the last one seen (the first one seen before it); empty when nobody is ever seen. */
export function targets(samples: ReadonlyArray<SubjectSample>, window: number): Array<[number, number]> {
  const withFaces = samples.filter((s) => s.faces.length > 0).length;
  // Motion stands in only for footage where faces are hardly ever found (someone turned away, a drawn or masked subject).
  const useMotion = withFaces < 0.2 * samples.length;
  const out: Array<[number, number] | null> = [];
  let prev: [number, number] | null = null;
  for (const s of samples) { const t = targetOf(s, prev, window, useMotion); out.push(t); if (t) prev = t; }
  const first = out.find((t) => t) ?? null;
  if (!first) return [];
  let last = first;
  return out.map((t) => { if (t) last = t; return last; });
}

/** A running median over `n` samples, per axis: one wrong detection never moves the frame. */
export function medianOf(points: ReadonlyArray<[number, number]>, n: number): Array<[number, number]> {
  const h = Math.floor(n / 2);
  const mid = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
  return points.map((_, i) => {
    const win = points.slice(Math.max(0, i - h), i + h + 1);
    return [mid(win.map((p) => p[0])), mid(win.map((p) => p[1]))];
  });
}

/**
 * The keyframes for a track of samples (evenly spaced, sorted by time). `window`: the share of the
 * camera's width the frame shows (DEFAULT_WINDOW for 9:16 from 16:9); the still zone scales with it.
 */
export function followKeys(samples: ReadonlyArray<SubjectSample>, mode: FollowMode, window: number = DEFAULT_WINDOW): FollowKey[] {
  const rule = MODE_RULES[mode];
  const pts = medianOf(targets(samples, window), rule.median);
  if (pts.length === 0) return [];
  const t = (i: number) => samples[i].t;
  const dead = [Math.max(0.02, rule.dead * window), Math.max(0.03, rule.dead * window * 1.5)];
  let cam: [number, number] = pts[0];
  const keys: FollowKey[] = [[r3(t(0)), r3(cam[0]), r3(cam[1])]];
  let outSince = -1;
  for (let i = 1; i < pts.length; i++) {
    const out = Math.abs(pts[i][0] - cam[0]) > dead[0] || Math.abs(pts[i][1] - cam[1]) > dead[1];
    if (!out) { outSince = -1; continue; }
    if (outSince < 0) outSince = i;
    if (t(i) - t(outSince) < rule.dwell) continue;
    // Where the person settles: the median of the next stretch, so the glide lands once.
    const ahead = pts.slice(i, i + Math.max(1, Math.round(rule.dwell / Math.max(1e-3, t(1) - t(0)))));
    const dest = medianOf(ahead, ahead.length)[Math.floor(ahead.length / 2)];
    const start = Math.max(t(outSince) - 0.1, keys[keys.length - 1][0]);
    const dur = Math.max(rule.glide, Math.hypot(dest[0] - cam[0], dest[1] - cam[1]) / rule.speed);
    if (start > keys[keys.length - 1][0] + 1e-3) keys.push([r3(start), r3(cam[0]), r3(cam[1])]);
    cam = dest;
    keys.push([r3(start + dur), r3(cam[0]), r3(cam[1])]);
    outSince = -1;
    while (i + 1 < pts.length && t(i + 1) < start + dur) i++;
    if (keys.length >= MAX_FOLLOW_KEYS - 1) break;
  }
  return keys;
}

/* ------------------------------------------------------------ storage */

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** A clean Keep-in-frame setting: sorted keys at increasing times, values 0..1, 3 places; undefined when it holds nothing. */
export function cleanFollow(v: unknown): FollowTrack | undefined {
  if (!isObj(v) || !isFollowMode(v.mode) || !Array.isArray(v.keys)) return undefined;
  const keys: FollowKey[] = [];
  for (const k of v.keys.slice(0, MAX_FOLLOW_KEYS)) {
    if (!Array.isArray(k) || k.length !== 3 || !k.every((n) => typeof n === 'number' && Number.isFinite(n))) continue;
    const key: FollowKey = [r3(Math.max(0, k[0] as number)), r3(clamp01(k[1] as number)), r3(clamp01(k[2] as number))];
    if (keys.length && key[0] <= keys[keys.length - 1][0]) continue;
    keys.push(key);
  }
  return keys.length ? { mode: v.mode, keys } : undefined;
}
