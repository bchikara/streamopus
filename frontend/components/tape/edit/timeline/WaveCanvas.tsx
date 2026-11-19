'use client';

import { useEffect, useImperativeHandle, useRef, type Ref } from 'react';
import { drawTimeline, type Scene } from './drawTimeline';

/**
 * The canvas behind the clips. It stays put while the content scrolls under
 * it (`sticky`), and is repainted straight from the scroll event through
 * `redraw`, not through React state, so the waveforms never lag the clips.
 */

export interface WaveCanvasHandle { redraw: (scrollLeft: number) => void }

export function WaveCanvas({ scene, ref }: { scene: Omit<Scene, 'scrollLeft'>; ref: Ref<WaveCanvasHandle> }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const latest = useRef(scene);
  latest.current = scene;
  const at = useRef(0);

  const paint = () => {
    const el = canvas.current;
    const s = latest.current;
    if (!el || s.width <= 0) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (el.width !== Math.round(s.width * dpr) || el.height !== Math.round(s.height * dpr)) { el.width = Math.round(s.width * dpr); el.height = Math.round(s.height * dpr); }
    const ctx = el.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawTimeline(ctx, { ...s, scrollLeft: at.current });
  };
  useImperativeHandle(ref, () => ({ redraw: (scrollLeft: number) => { at.current = scrollLeft; paint(); } }));
  useEffect(paint);

  return <canvas ref={canvas} aria-hidden className="pointer-events-none sticky left-0 top-0 z-[2] block" style={{ width: scene.width, height: scene.height }} />;
}
