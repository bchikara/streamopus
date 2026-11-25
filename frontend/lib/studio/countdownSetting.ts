import { useSyncExternalStore } from 'react';
import { logger } from '@/lib/logger';

/**
 * "Countdown before recording": seconds of 3-2-1 everyone sees before a take
 * starts, 0 for none. On by default at 3 s (Riverside and Zencastr count down
 * by default; Riverside lets the host turn it off). A preference of whoever
 * presses Record, kept in this browser.
 */

const KEY = 'cue:record-countdown-sec';
export const DEFAULT_COUNTDOWN_SEC = 3;

let cached: number | null = null;
const listeners = new Set<() => void>();

function read(): number {
  if (cached !== null) return cached;
  let value = DEFAULT_COUNTDOWN_SEC;
  try {
    const raw = typeof window === 'undefined' ? null : window.localStorage.getItem(KEY);
    const n = raw === null ? NaN : Number(raw);
    if (Number.isInteger(n) && n >= 0 && n <= 10) value = n;
  } catch (err) {
    logger.debug('[countdownSetting] storage unavailable', { err: String(err) });
  }
  cached = value;
  return value;
}

export const countdownSetting = {
  get: read,
  set(seconds: number) {
    cached = Math.max(0, Math.min(10, Math.round(seconds)));
    try { window.localStorage.setItem(KEY, String(cached)); } catch (err) { logger.debug('[countdownSetting] not saved', { err: String(err) }); }
    listeners.forEach((l) => l());
  },
  subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
};

export function useCountdownSeconds(): number {
  return useSyncExternalStore(countdownSetting.subscribe, countdownSetting.get, () => DEFAULT_COUNTDOWN_SEC);
}
