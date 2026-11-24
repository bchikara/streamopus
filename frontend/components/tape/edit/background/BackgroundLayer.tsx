'use client';

import { useEffect, useRef } from 'react';
import type { PictureLook } from '../picture/PictureFrame';
import { onLutsChanged } from '@/lib/edit/looksApi';
import { renderLook } from './render';

/**
 * The tile's picture with the background removed (render.ts), drawn over the tile every frame while the person's
 * video plays or rests. The video element underneath keeps playing (the player holds it to the clock) and is only
 * covered; when the background cannot be drawn yet (the segmenter loading, no WebGL2) the canvas is hidden and
 * the plain picture shows. A camera with a look (and no background removed) is drawn by this layer too (render.ts).
 * Pattern: Meet's and Zoom's background effects replace the picture in place, on the
 * person's own tile, with no separate preview.
 */
export function BackgroundLayer({ look, host }: { look: PictureLook; host: HTMLDivElement | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef(look);
  live.current = look;
  useEffect(() => {
    let raf = 0;
    let last = '';
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const c = canvas.current;
      const v = host?.querySelector('video');
      if (!c || !v) return;
      const box = c.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.round(box.width * dpr);
      const h = Math.round(box.height * dpr);
      // Draw again only when the frame, the size or the settings changed.
      const key = `${v.currentTime}|${w}x${h}|${JSON.stringify(live.current)}`;
      if (key === last) return;
      const out = renderLook(v, live.current, w, h);
      if (!out) { c.style.visibility = 'hidden'; if (host) host.style.visibility = ''; last = ''; return; }
      last = key;
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      const ctx = c.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(out, 0, 0);
      c.style.visibility = 'visible';
      // The picture underneath is covered; for a see-through background it must not show through either.
      if (host) host.style.visibility = 'hidden';
    };
    raf = requestAnimationFrame(draw);
    // An imported look's LUT arriving: draw again even on a paused frame.
    const off = onLutsChanged(() => { last = ''; });
    return () => { cancelAnimationFrame(raf); off(); if (host) host.style.visibility = ''; };
  }, [host]);
  return <canvas ref={canvas} data-testid="background-layer" aria-hidden className="pointer-events-none absolute inset-0 z-[2] h-full w-full" style={{ visibility: 'hidden' }} />;
}
