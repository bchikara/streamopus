'use client';

import { useEffect, useState } from 'react';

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
    let ctx: AudioContext | null = null;
    let raf = 0;
    let cancelled = false;
    let loudSince = 0;
    let restUntil = 0;
    const start = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: deviceId ? { deviceId: { exact: deviceId } } : true });
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
        ctx = new AudioContext();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        ctx.createMediaStreamSource(stream).connect(analyser);
        const data = new Uint8Array(analyser.fftSize);
        const tick = () => {
          analyser.getByteTimeDomainData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) { const v = (data[i] - 128) / 128; sum += v * v; }
          const level = Math.min(1, Math.sqrt(sum / data.length) * 3.2);
          const now = Date.now();
          if (level > SPEECH_LEVEL) loudSince = loudSince || now; else loudSince = 0;
          if (loudSince && now - loudSince > HOLD_MS && now > restUntil) {
            restUntil = now + REST_MS;
            setShow(true);
            setTimeout(() => setShow(false), SHOW_MS);
          }
          raf = requestAnimationFrame(tick);
        };
        tick();
      } catch { /* no mic access: no nudge */ }
    };
    void start();
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
      void ctx?.close().catch(() => undefined);
    };
  }, [muted, deviceId]);
  return { show, dismiss: () => setShow(false) };
}
