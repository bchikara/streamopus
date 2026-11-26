'use client';

import { useEffect, useState } from 'react';
import { sendBeat } from './certApi';

/** One beat every 30 s, matching the server's BEAT_SEC (backend utils/certificateRules.ts). */
const BEAT_MS = 30_000;

/**
 * Sends watch heartbeats while `active` (live: the page is visible; replay:
 * the video is playing). The first beat starts a stretch; the server credits
 * each later one by the real time since the last, capped, so a page left
 * open, a second tab or a fast client earn nothing extra. Stops when inactive.
 */
export function useWatchBeat(token: string, kind: 'live' | 'replay' | null, active: boolean): void {
  useEffect(() => {
    if (!kind || !active) return;
    void sendBeat(token, kind);
    const t = window.setInterval(() => void sendBeat(token, kind), BEAT_MS);
    return () => window.clearInterval(t);
  }, [token, kind, active]);
}

/** True while the tab is in front (watching live counts only then). */
export function usePageVisible(): boolean {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const update = () => setVisible(document.visibilityState === 'visible');
    update();
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  return visible;
}
