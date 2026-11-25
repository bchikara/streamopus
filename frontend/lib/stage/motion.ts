import type { Layer } from './scene';

/**
 * Animated in and out for graphics (vMix/OBS "title in/out", StreamYard
 * banners sliding in). Everything here is a pure function of time: a layer
 * carries when it was shown and hidden (server time turned into this clock by
 * lib/stage/show.ts), and its look at time `t` follows from those alone. So
 * the studio preview and the stream page draw the same frame at the same
 * moment, and a renderer that joins late lands on the finished state.
 *
 * Saved on the layer as props: `motionIn`, `motionOut`, `motionMs`,
 * `motionDelay` (mirrors backend utils/sceneSchema.ts). The renderer adds the
 * runtime `motionShownAt` / `motionHiddenAt`, never saved.
 */

export const MOTION_STYLES = ['none', 'fade', 'slideLeft', 'slideBottom', 'wipe', 'pop', 'type'] as const;
export type MotionStyle = (typeof MOTION_STYLES)[number];
export const MOTION_LABEL: Record<MotionStyle, string> = {
  none: 'None', fade: 'Fade', slideLeft: 'Slide from left', slideBottom: 'Slide up', wipe: 'Wipe', pop: 'Pop', type: 'Typewriter',
};
export const MOTION_LIMITS = { minMs: 100, maxMs: 3000, maxDelay: 2000, defaultMs: 500 } as const;
/** Longest an out animation can take (delay + length): how long a hidden graphic is kept drawn. */
export const OUT_GRACE_MS = MOTION_LIMITS.maxMs + MOTION_LIMITS.maxDelay;

export interface Motion { in: MotionStyle; out: MotionStyle; ms: number; delay: number }
export type MotionPhase = 'waiting' | 'in' | 'shown' | 'out' | 'gone';

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const styleOf = (v: unknown): MotionStyle => ((MOTION_STYLES as readonly string[]).includes(String(v)) ? (v as MotionStyle) : 'none');
const numOf = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** The layer's animation, or null when it has none (drawn as before, no clock needed). */
export function readMotion(props: Layer['props']): Motion | null {
  const m: Motion = {
    in: styleOf(props.motionIn), out: styleOf(props.motionOut),
    ms: clamp(numOf(props.motionMs, MOTION_LIMITS.defaultMs), MOTION_LIMITS.minMs, MOTION_LIMITS.maxMs),
    delay: clamp(numOf(props.motionDelay, 0), 0, MOTION_LIMITS.maxDelay),
  };
  return m.in === 'none' && m.out === 'none' ? null : m;
}

/** The props that give a layer this animation (for show graphics and the editor). */
export const motionProps = (m: Motion): Layer['props'] => ({ motionIn: m.in, motionOut: m.out, motionMs: m.ms, motionDelay: m.delay });

/** When it was shown and hidden, on this clock; null when unknown (drawn as fully on). */
export function motionTimes(props: Layer['props']): { shownAt: number | null; hiddenAt: number | null } {
  const at = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
  return { shownAt: at(props.motionShownAt), hiddenAt: at(props.motionHiddenAt) };
}

export interface MotionState {
  phase: MotionPhase;
  /** Linear progress through the current phase, 0 to 1 (1 while shown, 0 while waiting or gone). */
  p: number;
  /** How much of the graphic is on: 0 off, 1 fully on, linear. */
  amount: number;
  /** The style that applies now: the in style until it starts leaving, then the out style. */
  style: MotionStyle;
}

function inAmount(m: Motion, shownAt: number | null, t: number): number {
  if (shownAt === null || m.in === 'none') return 1;
  return clamp((t - shownAt - m.delay) / m.ms, 0, 1);
}

/**
 * The state at time `t`. In starts `delay` after `shownAt` and takes `ms`;
 * out starts `delay` after `hiddenAt` and takes `ms` (an out style of none
 * cuts it at that moment). Hidden part way in, it leaves from where it was.
 */
export function motionAt(m: Motion, shownAt: number | null, hiddenAt: number | null, t: number): MotionState {
  const inA = inAmount(m, shownAt, t);
  if (hiddenAt !== null && t >= hiddenAt + m.delay) {
    const p = m.out === 'none' ? 1 : clamp((t - hiddenAt - m.delay) / m.ms, 0, 1);
    const amount = Math.min(inA, 1 - p);
    return p >= 1 ? { phase: 'gone', p: 1, amount: 0, style: m.out } : { phase: 'out', p, amount, style: m.out };
  }
  if (shownAt === null || m.in === 'none') return { phase: 'shown', p: 1, amount: 1, style: m.in };
  if (t < shownAt + m.delay) return { phase: 'waiting', p: 0, amount: 0, style: m.in };
  return inA >= 1 ? { phase: 'shown', p: 1, amount: 1, style: m.in } : { phase: 'in', p: inA, amount: inA, style: m.in };
}

/** The time the last change ends (in or out finished), so a renderer knows how long to keep redrawing. */
export function motionEnds(m: Motion, shownAt: number | null, hiddenAt: number | null): number | null {
  if (hiddenAt !== null) return hiddenAt + m.delay + (m.out === 'none' ? 0 : m.ms);
  if (shownAt !== null && m.in !== 'none') return shownAt + m.delay + m.ms;
  return null;
}

/** Still moving (or about to) at `t`: in, out, waiting to come in, or shown and about to leave. */
export function motionBusy(m: Motion, shownAt: number | null, hiddenAt: number | null, t: number): boolean {
  const end = motionEnds(m, shownAt, hiddenAt);
  return end !== null && t < end;
}

const easeOut = (x: number) => 1 - (1 - x) ** 3;
const easeIn = (x: number) => x ** 3;
/** A small overshoot for Pop, like a badge landing. */
const backOut = (x: number) => { const c = 1.70158; return 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2; };

export interface MotionFrame { opacity: number; transform?: string; clipPath?: string;
  /** Typewriter: share of the characters shown, 0 to 1. */
  reveal?: number }

/** How the layer looks for a state: opacity, a transform and a clip, all relative to its own box. */
export function motionFrame(s: MotionState, isText: boolean): MotionFrame {
  if (s.phase === 'gone' || s.phase === 'waiting') return { opacity: 0 };
  if (s.phase === 'shown') return { opacity: 1 };
  const a = s.amount;
  // Eased visible amount: arriving slows down at the end, leaving speeds up.
  const e = s.phase === 'in' ? easeOut(a) : 1 - easeIn(1 - a);
  const style = s.style === 'type' && !isText ? 'wipe' : s.style;
  switch (style) {
    case 'fade': return { opacity: e };
    case 'slideLeft': return { opacity: Math.min(1, e * 2), transform: `translateX(${(-(1 - e) * 100).toFixed(2)}%)` };
    case 'slideBottom': return { opacity: Math.min(1, e * 2), transform: `translateY(${((1 - e) * 100).toFixed(2)}%)` };
    case 'wipe': return { opacity: 1, clipPath: `inset(0 ${((1 - e) * 100).toFixed(2)}% 0 0)` };
    case 'pop': return s.phase === 'in'
      ? { opacity: Math.min(1, a * 2), transform: `scale(${(0.6 + 0.4 * backOut(a)).toFixed(4)})` }
      : { opacity: e, transform: `scale(${(0.85 + 0.15 * e).toFixed(4)})` };
    case 'type': return { opacity: 1, reveal: a };
    default: return { opacity: s.phase === 'out' ? 0 : 1 };
  }
}

/** Defaults for the graphics fired from the Show panel when the scene sets none. */
export const SHOW_MOTION: Record<'lowerThird' | 'ticker' | 'goal' | 'countdown' | 'moment', Motion> = {
  lowerThird: { in: 'slideLeft', out: 'slideLeft', ms: 500, delay: 0 },
  ticker: { in: 'slideBottom', out: 'slideBottom', ms: 400, delay: 0 },
  goal: { in: 'pop', out: 'fade', ms: 400, delay: 0 },
  countdown: { in: 'fade', out: 'fade', ms: 400, delay: 0 },
  moment: { in: 'pop', out: 'fade', ms: 450, delay: 0 },
};
