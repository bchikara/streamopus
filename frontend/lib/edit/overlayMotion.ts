/**
 * Entry and exit animations of added sources (doc.overlays[].enter / .exit):
 * the pure rules, shared by the editor preview (components/tape/edit/overlays/
 * MotionBox.tsx) and the export's layer page (app/export-layer), so a frame
 * looks the same in both by construction. The server mirrors the limits and
 * the timing rule in backend/src/utils/overlayMotion.ts (the planner needs to
 * know which frames move). Checked by lib/edit/__checks__/motion.check.mjs.
 *
 * Presets (research in the report of 2026-11-23: the ones CapCut, Clipchamp,
 * Canva, Descript and Riverside all share): fade, rise (a short move up with a
 * fade, Canva's Rise / Clipchamp's smooth slide), slide (from the frame's edge,
 * a broadcast lower third), pop (scale with a small overshoot), wipe (a reveal
 * from one side) and typewriter (text only).
 *
 * Time runs on the overlay clock (seconds of it shown, kept pieces only;
 * lib/edit/overlays.ts overlayClock), so an overlay animates once at its real
 * start and once at its real end in the edited timeline. A cut inside it is
 * not an entry: the title stays put while the take jumps, as on the separate
 * overlay tracks of CapCut and Clipchamp, instead of bouncing at every cut.
 * The exit is its preset played backwards. When in and out do not both fit in
 * the time the overlay is seen, both are shortened in proportion.
 */

import type { Layer } from '@/lib/stage/scene';
import type { EditOverlay, MotionDir, MotionKind, OverlayMotion } from './doc';

export const MOTION_KINDS: readonly MotionKind[] = ['fade', 'rise', 'slide', 'pop', 'wipe', 'typewriter'];
export const MOTION_DIRS: readonly MotionDir[] = ['left', 'right', 'top', 'bottom'];
export const MOTION_LABEL: Record<MotionKind, string> = { fade: 'Fade', rise: 'Rise', slide: 'Slide', pop: 'Pop', wipe: 'Wipe', typewriter: 'Typewriter' };
/** iMovie's standard transition length; CapCut and Clipchamp start near it. Typing needs longer to read. */
export const DEFAULT_MOTION_SEC = 0.5;
export const DEFAULT_TYPE_SEC = 1;
export const MIN_MOTION_SEC = 0.1;
export const MAX_MOTION_SEC = 5;
/** How far a rise travels, % of the canvas height. */
export const RISE_PCT = 5;
/** Pop starts at this scale. */
const POP_FROM = 0.6;
const EPS = 1e-9;

export const hasDir = (k: MotionKind) => k === 'slide' || k === 'wipe';
export const typeable = (layer: Pick<Layer, 'type'>) => layer.type === 'text';

/** A preset with its starting length and direction. */
export function newMotion(kind: MotionKind, prev?: OverlayMotion): OverlayMotion {
  const sec = prev && prev.kind !== 'typewriter' && kind !== 'typewriter' ? prev.sec : kind === 'typewriter' ? DEFAULT_TYPE_SEC : DEFAULT_MOTION_SEC;
  return hasDir(kind) ? { kind, sec, dir: prev?.dir ?? 'left' } : { kind, sec };
}

/** In and out lengths as played: shortened in proportion when both do not fit in `total` seconds seen. */
export function motionTimes(o: Pick<EditOverlay, 'enter' | 'exit'>, total: number): { enter: number; exit: number } {
  const a = o.enter?.sec ?? 0;
  const b = o.exit?.sec ?? 0;
  if (a + b <= total + EPS || a + b <= 0) return { enter: a, exit: b };
  const k = Math.max(0, total) / (a + b);
  return { enter: a * k, exit: b * k };
}

export interface MotionPhase { motion: OverlayMotion; edge: 'enter' | 'exit'; /** 0 = gone, 1 = in place. */ p: number }

/** Where the overlay is in its animation at `clock` seconds shown of `total`, or null when it is in place. */
export function motionAt(o: Pick<EditOverlay, 'enter' | 'exit'>, clock: number, total: number): MotionPhase | null {
  const t = motionTimes(o, total);
  if (o.enter && t.enter > 0 && clock < t.enter - EPS) return { motion: o.enter, edge: 'enter', p: Math.max(0, clock / t.enter) };
  if (o.exit && t.exit > 0 && total - clock < t.exit - EPS) return { motion: o.exit, edge: 'exit', p: Math.max(0, (total - clock) / t.exit) };
  return null;
}

const outCubic = (p: number) => 1 - (1 - p) ** 3;
const outQuad = (p: number) => 1 - (1 - p) ** 2;
const inOutCubic = (p: number) => (p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2);
/** A gentle overshoot (peaks near 1.06), so a pop lands instead of stopping dead. */
const outBack = (p: number) => { const c = 1.2; return 1 + (c + 1) * (p - 1) ** 3 + c * (p - 1) ** 2; };

/** A layer's box after rotation, % of the canvas. */
export function boxOf(layer: Pick<Layer, 'x' | 'y' | 'w' | 'h' | 'rotation'>, canvas: { w: number; h: number }): { x0: number; y0: number; x1: number; y1: number } {
  const w = (layer.w / 100) * canvas.w;
  const h = (layer.h / 100) * canvas.h;
  const a = ((layer.rotation || 0) * Math.PI) / 180;
  const hw = (Math.abs(w * Math.cos(a)) + Math.abs(h * Math.sin(a))) / 2 / canvas.w * 100;
  const hh = (Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a))) / 2 / canvas.h * 100;
  const cx = layer.x + layer.w / 2;
  const cy = layer.y + layer.h / 2;
  return { x0: cx - hw, y0: cy - hh, x1: cx + hw, y1: cy + hh };
}

/** What the animation does to the overlay on one frame, in canvas %. */
export interface MotionFrame { opacity: number; tx: number; ty: number; scale: number; origin: { x: number; y: number }; clip: string | null; reveal: number | null }

/** Slide distance: from just past the frame's edge on that side (a margin covers a drop shadow). */
function slideFrom(dir: MotionDir, b: ReturnType<typeof boxOf>): { x: number; y: number } {
  const m = 3;
  if (dir === 'left') return { x: -(b.x1 + m), y: 0 };
  if (dir === 'right') return { x: 100 - b.x0 + m, y: 0 };
  if (dir === 'top') return { x: 0, y: -(b.y1 + m) };
  return { x: 0, y: 100 - b.y0 + m };
}

/** The clip that shows the part revealed so far, starting at `dir`'s side of the box. */
function wipeClip(dir: MotionDir, b: ReturnType<typeof boxOf>, e: number): string {
  const r = (n: number) => `${Math.max(0, Math.round(n * 1000) / 1000)}%`;
  if (dir === 'left') return `inset(0 ${r(100 - (b.x0 + (b.x1 - b.x0) * e))} 0 0)`;
  if (dir === 'right') return `inset(0 0 0 ${r(b.x1 - (b.x1 - b.x0) * e)})`;
  if (dir === 'top') return `inset(0 0 ${r(100 - (b.y0 + (b.y1 - b.y0) * e))} 0)`;
  return `inset(${r(b.y1 - (b.y1 - b.y0) * e)} 0 0 0)`;
}

/** The frame of an animation at progress `p` (0 gone, 1 in place) for a layer on a canvas. */
export function motionFrame(phase: MotionPhase, layer: Layer, canvas: { w: number; h: number }): MotionFrame {
  const p = Math.min(1, Math.max(0, phase.p));
  const b = boxOf(layer, canvas);
  const origin = { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 };
  const base: MotionFrame = { opacity: 1, tx: 0, ty: 0, scale: 1, origin, clip: null, reveal: null };
  const { kind, dir = 'left' } = phase.motion;
  switch (kind) {
    case 'fade': return { ...base, opacity: outQuad(p) };
    case 'rise': return { ...base, opacity: outQuad(p), ty: (1 - outCubic(p)) * RISE_PCT };
    case 'slide': { const from = slideFrom(dir, b); const k = 1 - outCubic(p); return { ...base, tx: from.x * k, ty: from.y * k }; }
    case 'pop': return { ...base, opacity: Math.min(1, p / 0.4), scale: POP_FROM + (1 - POP_FROM) * outBack(p) };
    case 'wipe': return { ...base, clip: wipeClip(dir, b, inOutCubic(p)) };
    case 'typewriter': {
      if (!typeable(layer)) return { ...base, opacity: outQuad(p) };
      const chars = Array.from(String(layer.props.text ?? '')).length;
      return { ...base, reveal: Math.floor(chars * p + EPS) };
    }
    default: return base;
  }
}

/** The text layer with only its first `reveal` characters showing (the rest keep their place, unseen). */
export function typed(layer: Layer, frame: MotionFrame | null): Layer {
  if (!frame || frame.reveal === null || layer.type !== 'text') return layer;
  return { ...layer, props: { ...layer.props, reveal: frame.reveal } };
}

/** CSS for the box around one overlay. Always the same element, so a video under it never restarts. */
export function motionCss(frame: MotionFrame | null): { opacity?: number; transform?: string; transformOrigin?: string; clipPath?: string } {
  if (!frame) return {};
  const t = [frame.tx || frame.ty ? `translate(${frame.tx}%, ${frame.ty}%)` : '', frame.scale !== 1 ? `scale(${frame.scale})` : ''].filter(Boolean).join(' ');
  return {
    ...(frame.opacity < 1 ? { opacity: frame.opacity } : {}),
    ...(t ? { transform: t, transformOrigin: `${frame.origin.x}% ${frame.origin.y}%` } : {}),
    ...(frame.clip ? { clipPath: frame.clip } : {}),
  };
}

/** Sets or clears one end's animation of one overlay; null when nothing changes. */
export function setMotion<D extends { overlays: EditOverlay[] }>(doc: D, id: string, edge: 'enter' | 'exit', motion: OverlayMotion | null): D | null {
  const at = doc.overlays.findIndex((o) => o.id === id);
  if (at < 0) return null;
  const o = doc.overlays[at];
  if (JSON.stringify(o[edge] ?? null) === JSON.stringify(motion)) return null;
  const next: EditOverlay = { ...o };
  if (motion) next[edge] = motion; else delete next[edge];
  return { ...doc, overlays: doc.overlays.map((x, i) => (i === at ? next : x)) };
}

/** Every added source gets this one's in and out (typewriter becomes a fade on anything that is not text). */
export function motionToAll<D extends { overlays: EditOverlay[] }>(doc: D, from: EditOverlay): D | null {
  const fit = (m: OverlayMotion | undefined, layer: Layer): OverlayMotion | undefined => (m && m.kind === 'typewriter' && !typeable(layer) ? { kind: 'fade', sec: DEFAULT_MOTION_SEC } : m);
  let changed = false;
  const overlays = doc.overlays.map((o) => {
    const next: EditOverlay = { ...o };
    delete next.enter; delete next.exit;
    const a = fit(from.enter, o.layer); const b = fit(from.exit, o.layer);
    if (a) next.enter = { ...a };
    if (b) next.exit = { ...b };
    if (JSON.stringify(next) !== JSON.stringify(o)) changed = true;
    return next;
  });
  return changed ? { ...doc, overlays } : null;
}
