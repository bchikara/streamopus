'use client';

import { useEffect, useState } from 'react';
import { logger } from '@/lib/logger';

/**
 * Keeps the screen on while `on` (Screen Wake Lock: Chrome on Android, Safari
 * on iOS 16.4+), so a phone does not lock and suspend the page mid-upload.
 * The browser drops the lock whenever the page is hidden; it is taken again
 * when the page comes back. True while a lock is held.
 */

interface Sentinel { release: () => Promise<void>; addEventListener: (type: 'release', fn: () => void) => void }
interface WakeLockApi { request: (type: 'screen') => Promise<Sentinel> }

export function useWakeLock(on: boolean): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    const api = (navigator as Navigator & { wakeLock?: WakeLockApi }).wakeLock;
    if (!on || !api) return;
    let sentinel: Sentinel | null = null;
    let stopped = false;
    const take = async () => {
      if (stopped || document.visibilityState !== 'visible') return;
      try {
        sentinel = await api.request('screen');
        setHeld(true);
        sentinel.addEventListener('release', () => setHeld(false));
      } catch (e) {
        logger.info('Screen wake lock not available', e);
      }
    };
    const onVisible = () => { if (document.visibilityState === 'visible') void take(); };
    void take();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', onVisible);
      void sentinel?.release().catch(() => undefined);
      setHeld(false);
    };
  }, [on]);
  return held;
}
