'use client';

import { useEffect, useRef } from 'react';

/**
 * What a bad call actually looks like, drawn from the live video underneath:
 * the picture drops to a tiny resolution and is scaled up with hard square
 * pixels, the frame rate falls to about ten a second, it freezes now and then,
 * and on some frames only random blocks update so stale squares hang around
 * (missing packets). `clipRight` is how much of the right side to leave
 * uncovered, for the before/after slider.
 */

const FPS = 10;
const LEVELS = [[80, 45], [64, 36], [96, 54], [52, 29]] as const;

export function PoorConnectionCanvas({ clipRight }: { clipRight: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const c = canvas.current;
    const video = c?.closest('[data-tile-media]')?.querySelector('video');
    const ctx = c?.getContext('2d');
    if (!c || !video || !ctx) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const scratch = document.createElement('canvas');
    const sctx = scratch.getContext('2d');
    let level = 0;
    let frozenUntil = 0;
    let raf = 0;
    let last = 0;

    const setLevel = (i: number) => {
      level = i;
      const [w, h] = LEVELS[i];
      c.width = w; c.height = h;
      scratch.width = w; scratch.height = h;
    };
    setLevel(0);

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (now - last < 1000 / FPS || video.readyState < 2) return;
      last = now;
      if (!reduce) {
        if (now < frozenUntil) return;
        const roll = Math.random();
        if (roll < 0.04) { frozenUntil = now + 300 + Math.random() * 600; return; }
        if (roll < 0.1) setLevel((level + 1 + Math.floor(Math.random() * 3)) % LEVELS.length);
      }
      const [w, h] = LEVELS[level];
      if (!reduce && sctx && Math.random() < 0.3) {
        sctx.drawImage(video, 0, 0, w, h);
        const block = Math.max(2, Math.round(w / 8));
        for (let y = 0; y < h; y += block) {
          for (let x = 0; x < w; x += block) {
            if (Math.random() < 0.55) ctx.drawImage(scratch, x, y, block, block, x, y, block, block);
          }
        }
        return;
      }
      ctx.drawImage(video, 0, 0, w, h);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <canvas
      ref={canvas}
      aria-hidden
      className="pointer-events-none absolute inset-0 h-full w-full [image-rendering:pixelated]"
      style={{ clipPath: `inset(0 ${clipRight}% 0 0)` }}
    />
  );
}
