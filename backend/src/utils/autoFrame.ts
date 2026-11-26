import type { Seat, Talk } from './clipFollow';
import type { SubjectSample } from './keepInFrame';

/**
 * Auto-frame faces for vertical and square clips: where the crop sits over time so the face of
 * whoever is talking stays framed, as keyframes [SOURCE seconds, crop x, crop y] (crop positions
 * 0..1 of the slack, the renderer's cropBias on each axis). Pure; checked by
 * utils/__checks__/auto-frame.check.ts. The renderer writes the same straight-line path as an ffmpeg
 * expression (services/clipAutoFrame/filter.ts) and the review plays it with frontend
 * lib/clips/autoFrame.ts, so the preview is the file.
 *
 * How it moves, like a camera operator (reference: openshorts-style face-tracked 9:16 crops,
 * OpusClip ReframeAnything, Riverside Magic Clips, Premiere Auto Reframe's slow setting):
 *  - a still zone: while the face stays near the middle of what is shown, the frame does not move;
 *  - a dwell: the face must be out of that zone for a moment before the frame goes after it, so a
 *    lean or a nod never pans;
 *  - a critically damped spring glides to the new place with no overshoot and no jerk;
 *  - a new speaker re-aims at once with a stiffer spring (a quick re-centre, not a slow drift);
 *  - two people who both talked a moment ago and both fit (a 1:1 usually) are framed together.
 * Who talks comes from the take's per-person transcript and the people's seats (clipFollowPlan),
 * when the take has them; otherwise the main face is kept, continuing from sample to sample.
 */

/** [SOURCE seconds, crop x position 0..1, crop y position 0..1]. */
export type FrameKey = [number, number, number];
/** How much of the picture the crop shows on each axis, 0..1 (1: no slack on that axis). */
export interface FrameWindow { w: number; h: number }
export interface Speakers { talks: ReadonlyArray<Talk>; seats: ReadonlyArray<Seat> }

export interface FrameRules {
  /** Path steps per second (the spring is run at this rate). */ rate: number;
  /** Half the still zone, as a share of what the crop shows. */ dead: number;
  /** How long a face must be out of the still zone before the frame moves, seconds. */ dwellSec: number;
  /** Spring stiffness for an ordinary move (settles in about 4.7/omega seconds). */ omega: number;
  /** Spring stiffness for a re-centre on a new speaker. */ omegaFast: number;
  /** How long the stiff spring is kept after a speaker change, seconds. */ fastSec: number;
  /** Two people who both talked within this many seconds are framed together when they fit. */ pairSec: number;
  /** Two faces fit when their span is at most this share of what the crop shows. */ fit: number;
  /** The crop's middle sits this share of its height below the face, so the head sits high. */ headroom: number;
  /** Faces narrower than this share of the picture are ignored. */ minFace: number;
  /** Largest straight-line error allowed when the path is reduced to keys, crop position. */ tolerance: number;
  /** The most keys a clip's path may have. */ maxKeys: number;
}
export const FRAME_RULES: FrameRules = {
  rate: 10, dead: 0.12, dwellSec: 0.5, omega: 3.5, omegaFast: 11, fastSec: 0.8,
  pairSec: 3, fit: 0.85, headroom: 0.12, minFace: 0.012, tolerance: 0.004, maxKeys: 600,
};

interface Target { x: number; y: number; who: string | null }

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));
const r4 = (n: number): number => Math.round(n * 10000) / 10000;

/** Crop position that puts a point `p` (0..1 of the picture) in the middle of a crop showing `win` of it. */
export function positionFor(p: number, win: number): number {
  if (!(win < 1)) return 0.5;
  return r4(clamp01((p - win / 2) / (1 - win)));
}

/** Who is talking at `t` (the latest talk that covers it), and everyone heard in the last `pairSec`. */
export function speakersAt(talks: ReadonlyArray<Talk>, t: number, pairSec: number): { now: string | null; recent: string[] } {
  let now: string | null = null;
  let latest = -Infinity;
  const recent = new Set<string>();
  for (const talk of talks) {
    if (talk.start <= t && talk.end >= t && talk.start >= latest) { now = talk.person; latest = talk.start; }
    if (talk.start <= t && talk.end >= t - pairSec) recent.add(talk.person);
  }
  return { now, recent: [...recent] };
}

type Face = [number, number, number, number];
const nearestTo = (faces: Face[], x: number): Face => faces.reduce((a, b) => (Math.abs(b[0] - x) < Math.abs(a[0] - x) ? b : a));
const span = (fs: Face[]): [number, number] => [Math.min(...fs.map((f) => f[0] - f[2] / 2)), Math.max(...fs.map((f) => f[0] + f[2] / 2))];

/** The point to frame when the take says who talks: their face, or both faces when two talked lately and fit. */
function speakerTarget(faces: Face[], t: number, sp: Speakers, win: FrameWindow, rules: FrameRules): Target | null {
  const { now, recent } = speakersAt(sp.talks, t, rules.pairSec);
  const seatOf = (id: string): Seat | undefined => sp.seats.find((s) => s.id === id);
  const seat = now ? seatOf(now) : undefined;
  if (!now || !seat) return null;
  const main = nearestTo(faces, seat.x);
  const others = recent.filter((id) => id !== now).map(seatOf).filter((s): s is Seat => Boolean(s));
  if (others.length === 1) {
    const other = nearestTo(faces, others[0].x);
    const [left, right] = span([main, other]);
    if (other !== main && right - left <= win.w * rules.fit) {
      return { x: (left + right) / 2, y: (main[1] + other[1]) / 2, who: [now, others[0].id].sort().join('+') };
    }
  }
  return { x: main[0], y: main[1], who: now };
}

/** The point to frame without speakers: everyone when they fit, else the main face continuing from `prev`. */
function faceTarget(faces: Face[], prev: Target | null, win: FrameWindow, rules: FrameRules): Target {
  const largest = faces.reduce((a, b) => (b[2] * b[3] > a[2] * a[3] ? b : a));
  const near = prev ? faces.reduce((a, b) => (Math.hypot(b[0] - prev.x, b[1] - prev.y) < Math.hypot(a[0] - prev.x, a[1] - prev.y) ? b : a)) : largest;
  const main = near[2] * near[3] >= 0.5 * largest[2] * largest[3] ? near : largest;
  const [left, right] = span(faces);
  if (faces.length > 1 && right - left <= win.w * rules.fit) return { x: (left + right) / 2, y: main[1], who: null };
  return { x: main[0], y: main[1], who: null };
}

/** Each sample's point (null when nobody is seen); motion stands in only where faces are hardly ever found. */
export function frameTargets(samples: ReadonlyArray<SubjectSample>, win: FrameWindow, sp: Speakers | null, rules: FrameRules = FRAME_RULES): Array<Target | null> {
  const withFaces = samples.filter((s) => s.faces.some((f) => f[2] >= rules.minFace)).length;
  const useMotion = withFaces < 0.2 * samples.length;
  const out: Array<Target | null> = [];
  let prev: Target | null = null;
  for (const s of samples) {
    const faces = s.faces.filter((f) => f[2] >= rules.minFace);
    let t: Target | null = null;
    if (faces.length) t = (sp && sp.seats.length ? speakerTarget(faces, s.t, sp, win, rules) : null) ?? faceTarget(faces, prev, win, rules);
    else if (useMotion && s.motion) t = { x: s.motion[0], y: s.motion[1], who: null };
    if (t) t = { ...t, y: t.y + rules.headroom * win.h };
    out.push(t);
    if (t) prev = t;
  }
  return out;
}

/** A running median of 3 per axis (one wrong detection never moves the frame); gaps held from the last point seen. */
export function steadyTargets(targets: ReadonlyArray<Target | null>): Target[] {
  const first = targets.find((t) => t);
  if (!first) return [];
  let last = first;
  const filled = targets.map((t) => { if (t) last = t; return last; });
  const mid = (a: number, b: number, c: number): number => Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
  return filled.map((t, i) => {
    const a = filled[Math.max(0, i - 1)];
    const c = filled[Math.min(filled.length - 1, i + 1)];
    return { x: mid(a.x, t.x, c.x), y: mid(a.y, t.y, c.y), who: t.who };
  });
}

/** One step of a critically damped spring towards `goal` (exact solution, stable at any step). */
export function springStep(x: number, v: number, goal: number, omega: number, dt: number): [number, number] {
  const e = Math.exp(-omega * dt);
  const change = x - goal;
  const temp = (v + omega * change) * dt;
  return [goal + (change + temp) * e, (v - omega * temp) * e];
}

interface Cam { x: number; vx: number; y: number; vy: number; gx: number; gy: number; outSince: number | null; fastUntil: number; who: string | null }

/** Aims the camera: at once on a new speaker, after the dwell when the point leaves the still zone. */
function aim(cam: Cam, p: Target, tau: number, win: FrameWindow, rules: FrameRules): void {
  if (p.who && cam.who && p.who !== cam.who) {
    cam.gx = p.x; cam.gy = p.y; cam.outSince = null; cam.fastUntil = tau + rules.fastSec;
  } else {
    const out = Math.abs(p.x - cam.gx) > rules.dead * win.w || Math.abs(p.y - cam.gy) > rules.dead * win.h * 1.5;
    if (!out) cam.outSince = null;
    else if (cam.outSince === null) cam.outSince = tau;
    if (out && cam.outSince !== null && tau - cam.outSince >= rules.dwellSec) { cam.gx = p.x; cam.gy = p.y; cam.outSince = null; }
  }
  if (p.who) cam.who = p.who;
}

/** The framed point over time, `rules.rate` steps a second: [SOURCE seconds, x, y] of the picture. */
export function cameraPath(times: ReadonlyArray<number>, points: ReadonlyArray<Target>, win: FrameWindow, rules: FrameRules = FRAME_RULES): FrameKey[] {
  if (points.length === 0) return [];
  const p0 = points[0];
  const cam: Cam = { x: p0.x, vx: 0, y: p0.y, vy: 0, gx: p0.x, gy: p0.y, outSince: null, fastUntil: -Infinity, who: p0.who };
  const dt = 1 / rules.rate;
  const end = times[times.length - 1];
  const out: FrameKey[] = [];
  let i = 0;
  for (let step = 0, tau = times[0]; tau <= end + 1e-9; step++, tau = times[0] + step * dt) {
    while (i + 1 < times.length && times[i + 1] <= tau + 1e-9) { i++; aim(cam, points[i], tau, win, rules); }
    const omega = tau < cam.fastUntil ? rules.omegaFast : rules.omega;
    if (step > 0) {
      [cam.x, cam.vx] = springStep(cam.x, cam.vx, cam.gx, omega, dt);
      [cam.y, cam.vy] = springStep(cam.y, cam.vy, cam.gy, omega, dt);
    }
    out.push([r4(tau), cam.x, cam.y]);
  }
  return out;
}

/** Fewest keys whose straight lines stay within `tol` of the path on both axes (Ramer-Douglas-Peucker on time). */
export function simplifyKeys(path: ReadonlyArray<FrameKey>, tol: number): FrameKey[] {
  if (path.length <= 2) return path.map((k) => [...k] as FrameKey);
  const keep = new Uint8Array(path.length);
  keep[0] = 1; keep[path.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, path.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop() as [number, number];
    let worst = -1;
    let at = -1;
    for (let k = a + 1; k < b; k++) {
      const u = (path[k][0] - path[a][0]) / Math.max(1e-9, path[b][0] - path[a][0]);
      const err = Math.max(Math.abs(path[a][1] + (path[b][1] - path[a][1]) * u - path[k][1]), Math.abs(path[a][2] + (path[b][2] - path[a][2]) * u - path[k][2]));
      if (err > worst) { worst = err; at = k; }
    }
    if (worst > tol && at > 0) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return path.filter((_, k) => keep[k]).map((k) => [...k] as FrameKey);
}

/**
 * The auto-frame keys over the sampled stretch, crop positions, SOURCE seconds. Empty when nobody
 * is ever seen (the clip then keeps its fixed crop or Follow the speaker).
 */
export function autoFrameKeys(samples: ReadonlyArray<SubjectSample>, win: FrameWindow, sp: Speakers | null = null, rules: FrameRules = FRAME_RULES): FrameKey[] {
  if (!(win.w < 1) && !(win.h < 1)) return [];
  const points = steadyTargets(frameTargets(samples, win, sp, rules));
  if (points.length === 0) return [];
  const path = cameraPath(samples.map((s) => s.t), points, win, rules)
    .map(([t, x, y]) => [t, positionFor(x, win.w), positionFor(y, win.h)] as FrameKey);
  let tol = rules.tolerance;
  let keys = simplifyKeys(path, tol);
  while (keys.length > rules.maxKeys) { tol *= 2; keys = simplifyKeys(path, tol); }
  return keys;
}

/** Crop position at a time: held before the first key and after the last, a straight line between two. */
export function frameAt(keys: ReadonlyArray<FrameKey>, t: number): { x: number; y: number } | null {
  if (keys.length === 0) return null;
  if (t <= keys[0][0]) return { x: keys[0][1], y: keys[0][2] };
  let lo = 0;
  let hi = keys.length - 1;
  if (t >= keys[hi][0]) return { x: keys[hi][1], y: keys[hi][2] };
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (keys[mid][0] <= t) lo = mid; else hi = mid; }
  const [t0, x0, y0] = keys[lo];
  const [t1, x1, y1] = keys[hi];
  const u = t1 > t0 ? (t - t0) / (t1 - t0) : 1;
  return { x: x0 + (x1 - x0) * u, y: y0 + (y1 - y0) * u };
}

/** One clip's keys in CLIP seconds (0 at its start): the position at the start, every key inside, the position at the end. */
export function clipFrameKeys(keys: ReadonlyArray<FrameKey>, startSec: number, endSec: number): FrameKey[] {
  const a = frameAt(keys, startSec);
  const b = frameAt(keys, endSec);
  if (!a || !b || !(endSec > startSec)) return [];
  const inside = keys.filter((k) => k[0] > startSec && k[0] < endSec).map(([t, x, y]) => [r4(t - startSec), x, y] as FrameKey);
  return [[0, r4(a.x), r4(a.y)], ...inside, [r4(endSec - startSec), r4(b.x), r4(b.y)]];
}

/** The crop's share of the picture on each axis for an output shape (the renderer's own sums). */
export function frameWindow(srcW: number, srcH: number, aspectW: number, aspectH: number): FrameWindow {
  if (!(srcW > 0 && srcH > 0)) return { w: 1, h: 1 };
  return { w: Math.min(srcW, (srcH * aspectW) / aspectH) / srcW, h: Math.min(srcH, (srcW * aspectH) / aspectW) / srcH };
}
