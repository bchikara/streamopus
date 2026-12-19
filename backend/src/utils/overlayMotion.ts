/**
 * Entry and exit animations of an edit's added sources: the stored shape, the
 * cleaning rule, and the timing rule the export planner needs to know which
 * frames move. Mirrors frontend/lib/edit/overlayMotion.ts (which also draws
 * them); keep the limits and `motionTimes` / `motionWindow` the same there.
 *
 * An overlay animates once at its real start and once at its real end, on
 * its own clock (seconds of it shown, kept pieces only), so a cut inside it
 * is not an entry. When in and out do not both fit in the time it is seen,
 * both are shortened in proportion.
 */

export const MOTION_KINDS = ['fade', 'rise', 'slide', 'pop', 'wipe', 'typewriter'] as const;
export const MOTION_DIRS = ['left', 'right', 'top', 'bottom'] as const;
export type MotionKind = (typeof MOTION_KINDS)[number];
export type MotionDir = (typeof MOTION_DIRS)[number];
export interface OverlayMotion { kind: MotionKind; sec: number; dir?: MotionDir }

export const MIN_MOTION_SEC = 0.1;
export const MAX_MOTION_SEC = 5;
/** How far a rise travels, % of the canvas height (frontend RISE_PCT). */
export const RISE_PCT = 5;
const EPS = 1e-9;

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * One end's animation as stored, or undefined (none, unknown preset, no usable length).
 * Typewriter types text only; on anything else it becomes a fade. Slide and wipe always carry a side.
 */
export function sanitizeMotion(raw: unknown, layerType: string): OverlayMotion | undefined {
  if (!isObject(raw) || !MOTION_KINDS.includes(raw.kind as MotionKind)) return undefined;
  if (typeof raw.sec !== 'number' || !Number.isFinite(raw.sec)) return undefined;
  const kind: MotionKind = raw.kind === 'typewriter' && layerType !== 'text' ? 'fade' : (raw.kind as MotionKind);
  const sec = round3(Math.min(MAX_MOTION_SEC, Math.max(MIN_MOTION_SEC, raw.sec)));
  if (kind !== 'slide' && kind !== 'wipe') return { kind, sec };
  return { kind, sec, dir: MOTION_DIRS.includes(raw.dir as MotionDir) ? (raw.dir as MotionDir) : 'left' };
}

/**
 * Both ends kept within a span `length` seconds long (in + out at most the length, shortened in proportion).
 * The editor applies the same rule again to the time actually seen, which cuts can make shorter.
 */
export function fitMotions(enter: OverlayMotion | undefined, exit: OverlayMotion | undefined, length: number): { enter?: OverlayMotion; exit?: OverlayMotion } {
  const a = enter?.sec ?? 0;
  const b = exit?.sec ?? 0;
  const k = a + b > length && a + b > 0 ? Math.max(0, length) / (a + b) : 1;
  const fit = (m: OverlayMotion | undefined) => (m ? { ...m, sec: Math.max(0.001, Math.floor(m.sec * k * 1000) / 1000) } : undefined);
  return { ...(enter ? { enter: fit(enter) } : {}), ...(exit ? { exit: fit(exit) } : {}) };
}

/** In and out lengths as played over `total` seconds seen (frontend overlayMotion.ts motionTimes). */
export function motionTimes(o: { enter?: OverlayMotion; exit?: OverlayMotion }, total: number): { enter: number; exit: number } {
  const a = o.enter?.sec ?? 0;
  const b = o.exit?.sec ?? 0;
  if (a + b <= total + EPS || a + b <= 0) return { enter: a, exit: b };
  const k = Math.max(0, total) / (a + b);
  return { enter: a * k, exit: b * k };
}

/** True when the overlay is mid-animation at `clock` seconds shown of `total` (frontend motionAt is not null). */
export function moving(o: { enter?: OverlayMotion; exit?: OverlayMotion }, clock: number, total: number): boolean {
  const t = motionTimes(o, total);
  if (o.enter && t.enter > 0 && clock < t.enter - EPS) return true;
  return Boolean(o.exit && t.exit > 0 && total - clock < t.exit - EPS);
}

/** Box in pixels. */
export interface Bounds { x0: number; y0: number; x1: number; y1: number }

/**
 * The area an animation can paint beyond the layer's resting box (pixels): a slide sweeps to the frame's
 * edge, a rise starts lower, a pop overshoots its size a little. Fade, wipe and typewriter stay inside.
 */
export function motionReach(b: Bounds, motions: Array<OverlayMotion | undefined>, canvas: { w: number; h: number }): Bounds {
  const out = { ...b };
  for (const m of motions) {
    if (!m) continue;
    if (m.kind === 'slide') {
      if (m.dir === 'left') out.x0 = 0;
      else if (m.dir === 'right') out.x1 = canvas.w;
      else if (m.dir === 'top') out.y0 = 0;
      else out.y1 = canvas.h;
    } else if (m.kind === 'rise') {
      out.y1 = Math.max(out.y1, b.y1 + (RISE_PCT / 100) * canvas.h);
    } else if (m.kind === 'pop') {
      const gx = (b.x1 - b.x0) * 0.06; const gy = (b.y1 - b.y0) * 0.06;
      out.x0 = Math.min(out.x0, b.x0 - gx); out.x1 = Math.max(out.x1, b.x1 + gx);
      out.y0 = Math.min(out.y0, b.y0 - gy); out.y1 = Math.max(out.y1, b.y1 + gy);
    }
  }
  return out;
}
