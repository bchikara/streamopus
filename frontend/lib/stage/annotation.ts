/**
 * Drawing on the program while presenting (tracker web-annotation). Mirrors
 * backend utils/annotation.ts: same op shapes, same reducer, so the studio,
 * the presenter window and the stream renderer agree. Coordinates are
 * fractions of the program canvas (0..1), so marks land in the same place at
 * every size. Pure (no React, no aliases): checked by
 * lib/stage/__checks__/annotation.check.mjs.
 */

export type AnnotTool = 'pen' | 'highlighter';
export type AnnotColor = 'lime' | 'white' | 'red';
/** What the presenter's pointer does; `laser` and `spotlight` leave nothing behind. */
export type PointerTool = AnnotTool | 'laser' | 'spotlight';

export type AnnotOp =
  | { t: 'stroke'; id: string; tool: AnnotTool; color: AnnotColor; pts: number[] }
  | { t: 'laser'; pts: number[] }
  | { t: 'spot'; x: number; y: number; r: number }
  | { t: 'spot'; off: true }
  | { t: 'clear' }
  | { t: 'keep'; on: boolean };

export interface Stroke { id: string; tool: AnnotTool; color: AnnotColor; pts: number[] }
export interface Spot { x: number; y: number; r: number }
/** A laser point with the local time it was drawn, for the fading trail. */
export interface LaserPoint { x: number; y: number; at: number }
export interface AnnotState { strokes: Stroke[]; spot: Spot | null; keep: boolean; laser: LaserPoint[] }

export const EMPTY_ANNOT: AnnotState = { strokes: [], spot: null, keep: false, laser: [] };
export const COLORS: Record<AnnotColor, string> = { lime: '#C7F000', white: '#FFFFFF', red: '#FF3B1F' };
/** How long a laser point stays visible, fading out (Keynote's and PowerPoint's laser trail is about this long). */
export const LASER_FADE_MS = 700;
/** Batches leave the drawing client at most this often. */
export const BATCH_MS = 50;
/** Points closer than this (fraction of the canvas) to the last one are skipped. */
export const MIN_STEP = 0.0025;
export const MAX_POINTS_PER_OP = 256;
export const MAX_STROKES = 300;
export const DEFAULT_SPOT_R = 0.16;

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const round4 = (n: number) => Math.round(n * 10_000) / 10_000;

/** A pointer position inside a box (client pixels) as a fraction of that box. */
export function normalizePoint(clientX: number, clientY: number, box: { left: number; top: number; width: number; height: number }): [number, number] {
  if (box.width <= 0 || box.height <= 0) return [0, 0];
  return [round4(clamp01((clientX - box.left) / box.width)), round4(clamp01((clientY - box.top) / box.height))];
}

/** A point on a layer's box (fractions of the layer) on the canvas, the layer at x/y/w/h percent of the canvas. */
export function layerToCanvas(u: number, v: number, rect: { x: number; y: number; w: number; h: number }): [number, number] {
  return [round4(clamp01((rect.x + clamp01(u) * rect.w) / 100)), round4(clamp01((rect.y + clamp01(v) * rect.h) / 100))];
}

function addStroke(strokes: Stroke[], op: Extract<AnnotOp, { t: 'stroke' }>): Stroke[] {
  const at = strokes.findIndex((s) => s.id === op.id);
  if (at < 0) {
    const next = [...strokes, { id: op.id, tool: op.tool, color: op.color, pts: op.pts }];
    return next.length > MAX_STROKES ? next.slice(next.length - MAX_STROKES) : next;
  }
  const copy = strokes.slice();
  copy[at] = { ...copy[at], pts: [...copy[at].pts, ...op.pts] };
  return copy;
}

/** Laser points of a batch on the local clock: the batch's last point is `now`, earlier ones by their offset. */
export function laserPoints(pts: number[], now: number): LaserPoint[] {
  const out: LaserPoint[] = [];
  let last = 0;
  for (let i = 0; i + 2 < pts.length; i += 3) last = Math.max(last, pts[i + 2]);
  for (let i = 0; i + 2 < pts.length; i += 3) out.push({ x: pts[i], y: pts[i + 1], at: now - (last - pts[i + 2]) });
  return out;
}

/** Laser points still visible at `now`, each with its opacity (1 when new, 0 at LASER_FADE_MS). */
export function laserTrail(points: LaserPoint[], now: number, fadeMs: number = LASER_FADE_MS): Array<LaserPoint & { alpha: number }> {
  return points.flatMap((p) => {
    const age = now - p.at;
    if (age >= fadeMs) return [];
    return [{ ...p, alpha: Math.max(0, Math.min(1, 1 - Math.max(0, age) / fadeMs)) }];
  });
}

/** The state after a batch. `now` stamps laser points; expired ones are dropped as new ones come. */
export function applyOps(state: AnnotState, ops: AnnotOp[], now: number): AnnotState {
  let s = state;
  for (const op of ops) {
    if (op.t === 'stroke') s = { ...s, strokes: addStroke(s.strokes, op) };
    else if (op.t === 'laser') s = { ...s, laser: [...s.laser.filter((p) => now - p.at < LASER_FADE_MS), ...laserPoints(op.pts, now)] };
    else if (op.t === 'spot') s = { ...s, spot: 'off' in op ? null : { x: op.x, y: op.y, r: op.r } };
    else if (op.t === 'clear') s = { ...s, strokes: [], spot: null, laser: [] };
    else if (op.t === 'keep') s = { ...s, keep: op.on };
  }
  return s;
}

/** The server's lasting state (no laser) as this client's state. */
export function fromServer(raw: unknown): AnnotState {
  if (!raw || typeof raw !== 'object') return EMPTY_ANNOT;
  const r = raw as { strokes?: unknown; spot?: unknown; keep?: unknown };
  const strokes = Array.isArray(r.strokes) ? (r.strokes as Stroke[]).filter((s) => s && typeof s.id === 'string' && Array.isArray(s.pts)) : [];
  const spot = r.spot && typeof r.spot === 'object' ? (r.spot as Spot) : null;
  return { strokes, spot, keep: r.keep === true, laser: [] };
}

/** What a slide change does here: strokes go unless kept (the server sends the same as ops; this is the local echo). */
export function clearOnSlideChange(state: AnnotState): AnnotState {
  return state.keep ? state : { ...state, strokes: [], laser: [] };
}

/** Flat points of a stroke as SVG path data on a W x H view box. */
export function pathOf(pts: number[], w: number, h: number): string {
  if (pts.length < 2) return '';
  let d = `M${(pts[0] * w).toFixed(1)} ${(pts[1] * h).toFixed(1)}`;
  if (pts.length === 2) return `${d}l0.01 0`;
  for (let i = 2; i + 1 < pts.length; i += 2) d += `L${(pts[i] * w).toFixed(1)} ${(pts[i + 1] * h).toFixed(1)}`;
  return d;
}

type PendingStroke = { id: string; tool: AnnotTool; color: AnnotColor; pts: number[] };

/**
 * Collects pointer points into ops and lets them out at most every BATCH_MS.
 * Points barely moved from the last one are skipped; a long stroke goes out
 * as several ops of the same id. `now` is injected so it can be checked.
 */
export class PointBatcher {
  private strokes: PendingStroke[] = [];
  private laser: number[] = [];
  private laserStart = 0;
  private other: AnnotOp[] = [];
  private lastSent = -Infinity;
  private lastPoint: [number, number] | null = null;
  private readonly batchMs: number;

  constructor(batchMs: number = BATCH_MS) { this.batchMs = batchMs; }

  /** A point of stroke `id`. Returns false when it was skipped as too close. */
  stroke(id: string, tool: AnnotTool, color: AnnotColor, x: number, y: number): boolean {
    const cur = this.strokes.find((s) => s.id === id);
    if (cur && this.lastPoint && Math.hypot(x - this.lastPoint[0], y - this.lastPoint[1]) < MIN_STEP) return false;
    this.lastPoint = [x, y];
    if (cur && cur.pts.length < MAX_POINTS_PER_OP * 2) cur.pts.push(x, y);
    else this.strokes.push({ id, tool, color, pts: [x, y] });
    return true;
  }

  /** Ends the current stroke so the next point of the same id is not compared with it. */
  lift(): void { this.lastPoint = null; }

  laserAt(x: number, y: number, now: number): void {
    if (!this.laser.length) this.laserStart = now;
    if (this.laser.length < MAX_POINTS_PER_OP * 3) this.laser.push(x, y, Math.round(now - this.laserStart));
  }

  /** Spotlight moves replace each other: only the latest is sent. Clear and keep go as they are. */
  push(op: AnnotOp): void {
    if (op.t === 'spot') this.other = this.other.filter((o) => o.t !== 'spot');
    this.other.push(op);
  }

  /** Ops ready to send at `now`, or null while the batch window is still open (unless forced). */
  take(now: number, force = false): AnnotOp[] | null {
    if (!force && now - this.lastSent < this.batchMs) return null;
    const ops: AnnotOp[] = [
      ...this.strokes.map((s): AnnotOp => ({ t: 'stroke', id: s.id, tool: s.tool, color: s.color, pts: s.pts })),
      ...(this.laser.length ? [{ t: 'laser', pts: this.laser } as AnnotOp] : []),
      ...this.other,
    ];
    this.strokes = [];
    this.laser = [];
    this.other = [];
    if (!ops.length) return null;
    this.lastSent = now;
    return ops;
  }
}
