'use client';

import { useCallback, useEffect, useState } from 'react';
import { cameraNeedsResume } from '@/lib/mobile/camera';

/** Time for the browser to bring the camera back by itself before we ask (LiveKit and iOS often do). */
const SETTLE_MS = 1500;

/**
 * True when the camera should be on but stopped giving a picture, typically
 * after the tab was hidden on iOS. Checked when the tab is shown again and
 * when the track ends or is muted by the system while the tab is visible.
 */
export function useCameraResume(stream: MediaStream | null, cameraOn: boolean): { stalled: boolean; clear: () => void } {
  const [stalled, setStalled] = useState(false);
  const clear = useCallback(() => setStalled(false), []);
  useEffect(() => {
    const track = stream?.getVideoTracks()[0] ?? null;
    if (!track || !cameraOn) { setStalled(false); return; }
    let timer = 0;
    const check = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (document.visibilityState === 'visible') setStalled(cameraNeedsResume(track, cameraOn));
      }, SETTLE_MS);
    };
    const onVisibility = () => { if (document.visibilityState === 'visible') check(); };
    const onUnmute = () => setStalled(false);
    setStalled(cameraNeedsResume(track, cameraOn) && track.readyState === 'ended');
    document.addEventListener('visibilitychange', onVisibility);
    track.addEventListener('ended', check);
    track.addEventListener('mute', check);
    track.addEventListener('unmute', onUnmute);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      track.removeEventListener('ended', check);
      track.removeEventListener('mute', check);
      track.removeEventListener('unmute', onUnmute);
    };
  }, [stream, cameraOn]);
  return { stalled, clear };
}

let lastHiddenAt = 0;

/** Remembers when the tab was last hidden, so a camera that stopped can be explained ("while Cue was in the background"). */
export function useHiddenClock(): void {
  useEffect(() => {
    const onVisibility = () => { if (document.visibilityState === 'hidden') lastHiddenAt = Date.now(); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);
}

/** True when the tab is hidden now or was hidden in the last `ms`. */
export function wasHiddenWithin(ms: number): boolean {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return true;
  return lastHiddenAt > 0 && Date.now() - lastHiddenAt < ms;
}
