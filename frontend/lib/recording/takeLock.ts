'use client';

/**
 * One uploader per take across this browser's tabs (Web Locks: a lock named
 * per take, held until the take's run settles). The studio claims the take it
 * records; a background resume (lib/recording/backgroundResume.ts) or a studio
 * recovering leftovers asks only if it is free, so a take still being recorded
 * or uploaded in another tab is never sent twice. Without Web Locks (very old
 * browsers) every claim succeeds within this tab, as before.
 */

const held = new Map<string, () => void>();

/** True when this tab now holds the take; false when this or another tab already does. */
export function claimTake(takeId: string): Promise<boolean> {
  if (held.has(takeId)) return Promise.resolve(false);
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (!locks) { held.set(takeId, () => undefined); return Promise.resolve(true); }
  return new Promise<boolean>((resolve) => {
    locks.request(`cue-take:${takeId}`, { ifAvailable: true }, (lock) => {
      if (!lock) { resolve(false); return undefined; }
      return new Promise<void>((release) => {
        held.set(takeId, release);
        resolve(true);
      });
    }).catch(() => resolve(false));
  });
}

/** The take settled (or was abandoned here): another tab may take it now. */
export function releaseTake(takeId: string): void {
  const release = held.get(takeId);
  held.delete(takeId);
  release?.();
}
