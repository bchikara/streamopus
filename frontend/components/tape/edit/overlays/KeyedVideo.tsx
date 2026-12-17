'use client';

import { useEffect, useRef, useState } from 'react';
import type { ChromaKey } from '@/lib/edit/background';
import { logger } from '@/lib/logger';
import { turnTable } from '../background/render';
import { makeKeyer } from './keyer';

/**
 * An added video with a chroma key, in the editor preview: the video element stays (the overlay clock steers it,
 * useOverlayClock.ts) but is not shown; each of its frames is drawn keyed (keyer.ts) on a canvas laid out the way
 * the video would be (object-fit). The export draws the frames ffmpeg keyed instead, through the same layer.
 * Without WebGL2, or for a file from another site that does not allow reading its pixels, the plain video shows.
 */
export function KeyedVideo({ src, fit, keyColor }: { src: string; fit: string; keyColor: ChromaKey }) {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const key = useRef(keyColor);
  key.current = keyColor;
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const v = video.current;
    const c = canvas.current;
    if (!v || !c) return;
    const keyer = makeKeyer(c);
    if (!keyer) { setFailed(true); return; }
    let raf = 0;
    const tick = () => {
      try { keyer.draw(v, key.current, turnTable(v)); } catch (e) { logger.warn('editor: a keyed video could not be drawn', e); setFailed(true); return; }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); keyer.dispose(); };
  }, []);
  return (
    <div className="relative h-full w-full" data-keyed="on">
      <video ref={video} src={src} crossOrigin="anonymous" muted playsInline preload="auto" className="absolute inset-0 h-full w-full"
        style={{ objectFit: fit as 'cover', opacity: failed ? 1 : 0 }} />
      <canvas ref={canvas} data-testid="keyed-video" className="absolute inset-0 h-full w-full" style={{ objectFit: fit as 'cover', visibility: failed ? 'hidden' : 'visible' }} />
    </div>
  );
}
