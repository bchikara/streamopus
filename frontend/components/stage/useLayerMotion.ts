'use client';

import { useEffect, useMemo, useState } from 'react';
import type { Layer } from '@/lib/stage/scene';
import { motionAt, motionFrame, motionTimes, readMotion, type Motion, type MotionFrame } from '@/lib/stage/motion';

/**
 * Plays a layer's in and out animation (lib/stage/motion.ts) on the clock:
 * frame by frame while it moves, a single timer while it waits, nothing once
 * it has settled. The frame comes from the time alone, so the studio preview
 * and the stream page agree whenever they draw.
 */

/** The viewer asked for less motion. Never applied to the stream output (`output`): viewers get the show as designed. */
export function useReducedMotion(output: boolean): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (output || typeof window === 'undefined' || !window.matchMedia) return;
    const q = window.matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setReduced(q.matches);
    on();
    q.addEventListener('change', on);
    return () => q.removeEventListener('change', on);
  }, [output]);
  return reduced && !output;
}

/** Reduced motion: graphics still come and go at the same moments, as a quick fade instead of moving. */
const calm = (m: Motion): Motion => ({ in: m.in === 'none' ? 'none' : 'fade', out: m.out === 'none' ? 'none' : 'fade', ms: 120, delay: m.delay });

/** Redraw on animation frames while moving, else at the next moment something starts. */
function useMotionClock(m: Motion | null, shownAt: number | null, hiddenAt: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  const key = m ? `${m.in}|${m.out}|${m.ms}|${m.delay}` : '';
  useEffect(() => {
    if (!m) return;
    let raf = 0;
    let timer = 0;
    const step = () => {
      const t = Date.now();
      setNow(t);
      const s = motionAt(m, shownAt, hiddenAt, t);
      if (s.phase === 'in' || s.phase === 'out') { raf = requestAnimationFrame(step); return; }
      const starts = [shownAt, hiddenAt].filter((x): x is number => x !== null).map((x) => x + m.delay).filter((x) => x > t);
      if (starts.length) timer = window.setTimeout(step, Math.min(...starts) - t);
    };
    raf = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(raf); window.clearTimeout(timer); };
  }, [key, shownAt, hiddenAt]); // eslint-disable-line react-hooks/exhaustive-deps -- `key` stands for the motion's values
  return now;
}

export interface LayerMotion {
  /** How to draw the layer's frame now; null when it has no animation. */
  frame: MotionFrame | null;
  /** The layer to draw (a typewriter text gets its revealed characters). */
  layer: Layer;
  /** Fully gone (out finished, or not in yet): skip drawing it. */
  hidden: boolean;
}

export function useLayerMotion(layer: Layer, output: boolean): LayerMotion {
  const reduced = useReducedMotion(output);
  const base = useMemo(() => readMotion(layer.props), [layer.props]);
  const m = base && reduced ? calm(base) : base;
  const { shownAt, hiddenAt } = motionTimes(layer.props);
  const now = useMotionClock(m, shownAt, hiddenAt);
  if (!m) return { frame: null, layer, hidden: false };
  const state = motionAt(m, shownAt, hiddenAt, now);
  const isText = layer.type === 'text';
  const frame = motionFrame(state, isText);
  if (frame.reveal === undefined || !isText) return { frame, layer, hidden: state.phase === 'gone' || state.phase === 'waiting' };
  const chars = Array.from(String(layer.props.text)).length;
  return { frame, layer: { ...layer, props: { ...layer.props, reveal: Math.round(frame.reveal * chars) } }, hidden: false };
}
