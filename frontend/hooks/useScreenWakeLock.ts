'use client';

import { useEffect } from 'react';
import { createScreenWakeLock, type WakeLockNavigator } from '@/lib/mobile/wakeLock';
import { logger } from '@/lib/logger';

/** Keeps the screen awake while `active` (in the studio), where the browser supports it. */
export function useScreenWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active || typeof navigator === 'undefined' || typeof document === 'undefined') return;
    const lock = createScreenWakeLock(navigator as Navigator & WakeLockNavigator, document, (e) => {
      // Refused when battery saver is on or the page is not focused: the screen just sleeps as usual.
      logger.debug('Screen wake lock not granted', e);
    });
    if (!lock.supported) return;
    void lock.start();
    return () => { void lock.stop(); };
  }, [active]);
}
