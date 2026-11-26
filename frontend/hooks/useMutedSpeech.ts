'use client';

import { useEffect, useState } from 'react';
import { watchLevel } from '@/lib/audio/levelMeter';

/**
 * "You're talking while muted": 45% of people admit forgetting they were muted
 * (Zoom 2022) and HN threads single out Zoom and Meet's warning as the feature
 * they like. While muted, a local level reading of the mic (never recorded or
 * sent) watches for speech; ~0.5 s of it shows the nudge for a few seconds,
 * then it rests so it does not nag. The mic is already captured while muted
 * (the call mutes the track, it does not release the device), so nothing new
 * is opened from the person's point of view.
 */

const SPEECH_LEVEL = 0.09;
const HOLD_MS = 500;
const SHOW_MS = 5000;
const REST_MS = 20000;

export function useMutedSpeech(muted: boolean, deviceId?: string | null): { show: boolean; dismiss: () => void } {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!muted) { setShow(false); return; }
    let stream: MediaStream | null = null;
    let stopMeter: (() => void) | null = null;
    let hideTimer = 0;
    let cancelled = false;
    let loudSince = 0;
    let restUntil = 0;
    const start = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: deviceId ? { deviceId: { exact: deviceId } } : true });
        const track = stream.getAudioTracks()[0];
        if (cancelled || !track) { stream.getTracks().forEach((t) => t.stop()); return; }
        // The page's shared meter (~15 readings a second), not a 60 fps loop for as long as the mic is muted.
        stopMeter = watchLevel(track, (rms) => {
          const level = Math.min(1, rms * 3.2);
          const now = Date.now();
          if (level > SPEECH_LEVEL) loudSince = loudSince || now; else loudSince = 0;
          if (loudSince && now - loudSince > HOLD_MS && now > restUntil) {
            restUntil = now + REST_MS;
            setShow(true);
            window.clearTimeout(hideTimer);
            hideTimer = window.setTimeout(() => setShow(false), SHOW_MS);
          }
        });
      } catch { /* no mic access: no nudge */ }
    };
    void start();
    return () => {
      cancelled = true;
      stopMeter?.();
      window.clearTimeout(hideTimer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [muted, deviceId]);
  return { show, dismiss: () => setShow(false) };
}
