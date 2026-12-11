/**
 * Live auto-framing (vfx-auto-framing): where the camera's crop sits, frame by frame, so the person's face
 * stays framed as they move, like Apple's Center Stage and Meet's / Zoom's auto framing. Pure (no DOM), so
 * lib/video/__checks__/live-framing.check.mjs runs it in node.
 *
 * It moves like the clip auto-framing (backend utils/autoFrame.ts, the same rules and the same spring):
 *  - a still zone: while the face stays near the middle of what is shown, the frame does not move;
 *  - a dwell: the face must be out of that zone for a moment before the frame goes after it, so a nod
 *    or a lean never pans;
 *  - a critically damped spring glides to the new place with no overshoot (springStep, the same exact
 *    solution as the clip path);
 *  - the zoom follows the face size slowly, and only within its own still band, so it never breathes;
 *  - nobody seen for a while: back out to the whole picture, gently.
 * Live there is no future to look at, so this is the clip path run forward one step at a time.
 */

/** A detected face: centre and size, 0..1 of the picture. */
export interface FaceBox { x: number; y: number; w: number; h: number }
/** The crop shown: top-left and size, 0..1 of the picture (the shader's UV window). */
export interface Crop { x: number; y: number; w: number; h: number }

export interface FramingRules {
  /** Half the still zone, as a share of what the crop shows (autoFrame.ts FRAME_RULES.dead). */ dead: number;
  /** Seconds out of the still zone before the frame moves (FRAME_RULES.dwellSec). */ dwellSec: number;
  /** Spring stiffness for pan (FRAME_RULES.omega). */ omega: number;
  /** Spring stiffness for zoom: slower than pan. */ omegaZoom: number;
  /** The face's width as a share of the crop's width that the zoom aims for. */ faceShare: number;
  /** The most the picture is pushed in. */ maxZoom: number;
  /** The zoom moves only when the wanted zoom differs by more than this share. */ zoomBand: number;
  /** The crop's middle sits this share of its height below the face, so the head sits high (FRAME_RULES.headroom). */ headroom: number;
  /** Faces narrower than this share of the picture are ignored (too far away to frame). */ minFace: number;
  /** Seconds without a face before the frame eases back to the whole picture. */ lostSec: number;
}

export const FRAMING_RULES: FramingRules = {
  dead: 0.12, dwellSec: 0.5, omega: 3.5, omegaZoom: 1.6, faceShare: 0.3, maxZoom: 1.7, zoomBand: 0.12, headroom: 0.08, minFace: 0.04, lostSec: 2.5,
};

export interface FramingState {
  x: number; vx: number; y: number; vy: number; z: number; vz: number;
  gx: number; gy: number; gz: number;
  outSince: number | null;
  lastSeen: number;
}

export const FULL_FRAME: Crop = { x: 0, y: 0, w: 1, h: 1 };

export function initialFraming(): FramingState {
  return { x: 0.5, vx: 0, y: 0.5, vy: 0, z: 1, vz: 0, gx: 0.5, gy: 0.5, gz: 1, outSince: null, lastSeen: -Infinity };
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** One step of a critically damped spring towards `goal` (backend utils/autoFrame.ts springStep). */
export function springStep(x: number, v: number, goal: number, omega: number, dt: number): [number, number] {
  const e = Math.exp(-omega * dt);
  const change = x - goal;
  const temp = (v + omega * change) * dt;
  return [goal + (change + temp) * e, (v - omega * temp) * e];
}

/** The biggest face that is big enough, else null. */
export function mainFace(faces: ReadonlyArray<FaceBox>, rules: FramingRules = FRAMING_RULES): FaceBox | null {
  const big = faces.filter((f) => f.w >= rules.minFace && Number.isFinite(f.x) && Number.isFinite(f.y));
  if (!big.length) return null;
  return big.reduce((a, b) => (b.w * b.h > a.w * a.h ? b : a));
}

/** Feed a detection (or none) at `t` seconds: moves the goal past the still zone after the dwell. */
export function observe(s: FramingState, face: FaceBox | null, t: number, rules: FramingRules = FRAMING_RULES): void {
  if (!face || !(face.w >= rules.minFace)) {
    if (t - s.lastSeen >= rules.lostSec) { s.gx = 0.5; s.gy = 0.5; s.gz = 1; s.outSince = null; }
    return;
  }
  const firstSight = !Number.isFinite(s.lastSeen);
  s.lastSeen = t;
  const wantZ = clamp(rules.faceShare / face.w, 1, rules.maxZoom);
  if (firstSight || Math.abs(wantZ - s.gz) / s.gz > rules.zoomBand) s.gz = wantZ;
  const win = 1 / s.gz;
  const px = face.x;
  const py = face.y + rules.headroom * win;
  if (firstSight) { s.gx = px; s.gy = py; s.outSince = null; return; }
  const out = Math.abs(px - s.gx) > rules.dead * win || Math.abs(py - s.gy) > rules.dead * win * 1.5;
  if (!out) { s.outSince = null; return; }
  if (s.outSince === null) s.outSince = t;
  if (t - s.outSince >= rules.dwellSec) { s.gx = px; s.gy = py; s.outSince = null; }
}

/** Framing turned off: the goal is the whole picture again, and the next face is a first sight. */
export function letGo(s: FramingState): void {
  s.gx = 0.5; s.gy = 0.5; s.gz = 1; s.outSince = null; s.lastSeen = -Infinity;
}

/** Advance the spring by `dt` seconds. */
export function stepFraming(s: FramingState, dt: number, rules: FramingRules = FRAMING_RULES): void {
  const d = clamp(dt, 0, 0.25);
  [s.x, s.vx] = springStep(s.x, s.vx, s.gx, rules.omega, d);
  [s.y, s.vy] = springStep(s.y, s.vy, s.gy, rules.omega, d);
  [s.z, s.vz] = springStep(s.z, s.vz, s.gz, rules.omegaZoom, d);
}

/** The crop for the current state: a window 1/zoom of the picture around the point, held inside it. */
export function cropOf(s: FramingState, rules: FramingRules = FRAMING_RULES): Crop {
  const z = clamp(s.z, 1, rules.maxZoom);
  const w = 1 / z;
  return { x: clamp(s.x - w / 2, 0, 1 - w), y: clamp(s.y - w / 2, 0, 1 - w), w, h: w };
}

/** Faces from MediaPipe's detector (pixel boxes) as FaceBoxes of the picture. */
export function facesFrom(boxes: ReadonlyArray<{ originX: number; originY: number; width: number; height: number }>, width: number, height: number): FaceBox[] {
  if (!(width > 0 && height > 0)) return [];
  return boxes.map((b) => ({ x: (b.originX + b.width / 2) / width, y: (b.originY + b.height / 2) / height, w: b.width / width, h: b.height / height }));
}

/** Detections a second: a few are plenty for a frame that moves this slowly; fewer on low power. */
export const detectEveryMs = (low: boolean): number => (low ? 500 : 200);
