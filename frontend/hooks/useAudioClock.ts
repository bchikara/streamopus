'use client';

import { useCallback, useEffect, useState } from 'react';
import { getAudioClock, probeAudioClock, subscribeAudioClock, type AudioClockState } from '@/lib/media/audioClock';

/**
 * Whether the computer's sound is running (lib/media/audioClock). Checks once
 * when enabled. A browser that holds audio until the first click reports
 * 'suspended', which is not shown as a problem: the check simply runs again
 * on the person's next click or key press.
 */
export function useAudioClock(enabled = true): { state: AudioClockState; checking: boolean; recheck: () => void } {
  const [state, setState] = useState<AudioClockState>(getAudioClock);
  const [checking, setChecking] = useState(false);

  useEffect(() => subscribeAudioClock(setState), []);

  useEffect(() => {
    if (!enabled) return;
    void probeAudioClock();
  }, [enabled]);

  useEffect(() => {
    if (!enabled || state !== 'suspended') return;
    const again = () => { void probeAudioClock(); };
    window.addEventListener('pointerdown', again, { once: true });
    window.addEventListener('keydown', again, { once: true });
    return () => {
      window.removeEventListener('pointerdown', again);
      window.removeEventListener('keydown', again);
    };
  }, [enabled, state]);

  const recheck = useCallback(() => {
    setChecking(true);
    void probeAudioClock().finally(() => setChecking(false));
  }, []);
  return { state, checking: checking || state === 'checking', recheck };
}
