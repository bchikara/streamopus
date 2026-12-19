import { useCallback, useSyncExternalStore } from 'react';
import { logger } from '@/lib/logger';
import { DEFAULT_BOARD, readBoardPrefs, type BoardPrefs } from './boardPrefs';

/**
 * Soundboard settings saved per user (keyed by the signed-in user's id) in
 * this browser, like the record countdown setting (lib/studio/countdownSetting.ts).
 * Uploaded sounds live in this tab only, so their settings travel with them here.
 */

const keyFor = (userId: string) => `cue:soundboard:${userId || 'anon'}`;
const cache = new Map<string, BoardPrefs>();
const listeners = new Set<() => void>();

function read(userId: string): BoardPrefs {
  const hit = cache.get(userId);
  if (hit) return hit;
  let value = DEFAULT_BOARD;
  try {
    const raw = typeof window === 'undefined' ? null : window.localStorage.getItem(keyFor(userId));
    if (raw) value = readBoardPrefs(JSON.parse(raw));
  } catch (err) {
    logger.debug('[soundboard] settings unreadable', { err: String(err) });
  }
  cache.set(userId, value);
  return value;
}

function write(userId: string, next: BoardPrefs): void {
  cache.set(userId, next);
  try { window.localStorage.setItem(keyFor(userId), JSON.stringify(next)); } catch (err) { logger.debug('[soundboard] settings not saved', { err: String(err) }); }
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** This user's board settings and a setter that saves them. */
export function useBoardPrefs(userId: string): [BoardPrefs, (update: (prev: BoardPrefs) => BoardPrefs) => void] {
  const prefs = useSyncExternalStore(subscribe, () => read(userId), () => DEFAULT_BOARD);
  const update = useCallback((fn: (prev: BoardPrefs) => BoardPrefs) => write(userId, fn(read(userId))), [userId]);
  return [prefs, update];
}
