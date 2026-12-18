'use client';

import { useEffect, useRef } from 'react';
import type { PictureLook } from '../picture/PictureFrame';
import { onLutsChanged } from '@/lib/edit/looksApi';
import { renderLook } from './render';
import { shownVideo } from '../picture/sample';

/**
 * The tile's picture with the background removed (render.ts), drawn over the tile every frame while the person's
 * video plays or rests. The video element underneath keeps playing (the player holds it to the clock) and is only
 * covered; when the background cannot be drawn yet (the segmenter loading, no WebGL2) the canvas is hidden and
 * the plain picture shows. A camera with a look (and no background removed) is drawn by this layer too (render.ts).
 * Pattern: Meet's and Zoom's background effects replace the picture in place, on the
 * person's own tile, with no separate preview.
 *
 * It draws the element the player shows (picture/sample.ts shownVideo), not the first one in the tile: after a
 * cut that is the hidden element waiting at the next cut, which froze the picture or showed the wrong moment.
 * While the shown element seeks or waits for data (a slip re-seeked, a sped-up clip catching up) the last picture
 * drawn stays up, as a video element keeps its last frame: hiding the layer for those frames flashed the plain
 * picture (or the tile behind it) on and off.
 */
export function BackgroundLayer({ look, host }: { look: PictureLook; host: HTMLDivElement | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef(look);
  live.current = look;
  useEffect(() => {
    let raf = 0;
    let last = '';
    let lastEl: HTMLVideoElement | null = null;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const c = canvas.current;
      const v = shownVideo(host);
      if (!c || !v) return;
      // Mid-seek or short of data: keep the picture already drawn (the next frame that can be drawn replaces it).
      if (last && (v.seeking || v.readyState < 2)) return;
      const box = c.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.round(box.width * dpr);
      const h = Math.round(box.height * dpr);
      // Draw again only when the frame, the size or the settings changed.
      const key = `${v.currentTime}|${w}x${h}|${JSON.stringify(live.current)}`;
      if (key === last && v === lastEl) return;
      const out = renderLook(v, live.current, w, h);
      if (!out) { c.style.visibility = 'hidden'; if (host) host.style.visibility = ''; last = ''; return; }
      last = key;
      lastEl = v;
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
