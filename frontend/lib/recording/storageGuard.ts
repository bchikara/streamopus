import { logger } from '@/lib/logger';

/**
 * How full this browser's storage is, for the crash journal
 * (lib/recording/takeJournal.ts). While uploads keep up the journal stays
 * small, but offline it grows with every second recorded. `low` shows a calm
 * line; `full` also stops writing new chunks to the journal (they wait in
 * memory until their part is uploaded), so a full disk can never make the
 * browser refuse the writes mid-take. Pure apart from `watchStorage`.
 */

export type StoragePressure = 'ok' | 'low' | 'full';

const MB = 1024 * 1024;
/** Below this much room left (or above the share used), say so. */
export const LOW_FREE_BYTES = 1024 * MB;
export const LOW_USED_RATIO = 0.85;
/** Below this, stop journaling new chunks. */
export const FULL_FREE_BYTES = 200 * MB;
export const FULL_USED_RATIO = 0.97;
export const STORAGE_CHECK_MS = 20_000;

export function storagePressure(estimate: { usage?: number; quota?: number } | null | undefined): StoragePressure {
  const quota = estimate?.quota ?? 0;
  const usage = estimate?.usage ?? 0;
  // No answer (old browser, private mode): nothing to judge, so never block on it.
  if (!(quota > 0)) return 'ok';
  const free = quota - usage;
  const used = usage / quota;
  if (free < FULL_FREE_BYTES || used >= FULL_USED_RATIO) return 'full';
  if (free < LOW_FREE_BYTES || used >= LOW_USED_RATIO) return 'low';
  return 'ok';
}

/** Reads the estimate now and every STORAGE_CHECK_MS; returns the stop function. */
export function watchStorage(onPressure: (p: StoragePressure) => void): () => void {
  const storage = typeof navigator !== 'undefined' ? navigator.storage : undefined;
  if (!storage?.estimate || typeof window === 'undefined') return () => undefined;
  let last: StoragePressure | null = null;
  const check = () => {
    storage.estimate().then((e) => {
      const p = storagePressure(e);
      if (p !== last) {
        if (p !== 'ok') logger.warn('[StorageGuard] browser storage is filling up', { pressure: p, usage: e.usage, quota: e.quota });
        last = p;
        onPressure(p);
      }
    }).catch((err: unknown) => logger.debug('[StorageGuard] estimate failed', { err: String(err) }));
  };
  check();
  const id = window.setInterval(check, STORAGE_CHECK_MS);
  return () => window.clearInterval(id);
}
