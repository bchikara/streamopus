'use client';

import { useEffect, useState } from 'react';

/**
 * The viewer's own email drawn over the live player and the replay, when the
 * host turned it on (backend utils/recordingPolicy.ts). The pattern is the
 * dynamic watermark of Vimeo, Kaltura and VdoCipher: faint, never in the way,
 * and moving to a new spot every so often so it cannot be cropped or covered
 * in one place, which makes a screen recording traceable to the person who
 * made it. A deterrent drawn in the browser, not DRM: the stream and the
 * replay file are not changed, and someone determined can still remove it.
 */

const SPOTS = [
  'left-[8%] top-[12%]', 'right-[8%] top-[18%]', 'left-[30%] top-[45%]',
  'right-[12%] bottom-[22%]', 'left-[10%] bottom-[16%]', 'right-[35%] top-[30%]',
] as const;
const MOVE_MS = 20_000;

export function Watermark({ text }: { text: string | null | undefined }) {
  const [spot, setSpot] = useState(0);
  useEffect(() => {
    if (!text) return;
    const id = window.setInterval(() => setSpot((s) => (s + 1 + Math.floor(Math.random() * (SPOTS.length - 1))) % SPOTS.length), MOVE_MS);
    return () => window.clearInterval(id);
  }, [text]);
  if (!text) return null;
  return (
    <div aria-hidden="true" data-testid="watermark" className="pointer-events-none absolute inset-0 z-10 select-none overflow-hidden">
      <span className={`absolute ${SPOTS[spot]} rotate-[-12deg] whitespace-nowrap font-mono text-[13px] text-white/35 transition-all duration-1000 [text-shadow:0_1px_2px_rgba(0,0,0,0.6)] sm:text-[15px]`}>{text}</span>
      <span className="absolute bottom-2 right-3 whitespace-nowrap font-mono text-[11px] text-white/25 [text-shadow:0_1px_2px_rgba(0,0,0,0.6)]">{text}</span>
    </div>
  );
}
