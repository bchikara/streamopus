/**
 * Keeps the screen on while someone is in the studio (Screen Wake Lock API).
 * A phone that dims and locks mid-take stops the camera on iOS and drops the
 * call on some Androids; Meet and Zoom web both hold a wake lock in a call.
 *
 * The browser releases the lock whenever the tab is hidden, so it is asked
 * for again when the tab comes back. Where the API is missing (older Safari,
 * Firefox before 126) this does nothing. Dependencies are passed in so the
 * logic is checked without a browser (lib/mobile/__checks__).
 */

export interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
}

export interface WakeLockNavigator {
  wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
}

export interface VisibilityDocument {
  visibilityState: string;
  addEventListener: (type: 'visibilitychange', fn: () => void) => void;
  removeEventListener: (type: 'visibilitychange', fn: () => void) => void;
}

export interface ScreenWakeLock {
  readonly supported: boolean;
  /** Asks for the lock now and again each time the tab is shown. */
  start: () => Promise<void>;
  /** Lets the screen sleep again and stops asking. */
  stop: () => Promise<void>;
  /** True while a lock is held. */
  held: () => boolean;
}

export function createScreenWakeLock(nav: WakeLockNavigator, doc: VisibilityDocument, onError?: (e: unknown) => void): ScreenWakeLock {
  const api = nav.wakeLock;
  let sentinel: WakeLockSentinelLike | null = null;
  let wanted = false;
  let pending: Promise<void> | null = null;

  const acquire = async (): Promise<void> => {
    if (!api || !wanted || doc.visibilityState !== 'visible') return;
    if (sentinel && !sentinel.released) return;
    if (pending) return pending;
    pending = api.request('screen')
      .then((s) => {
        // Stopped while the request was in flight: give it straight back.
        if (!wanted) { void s.release().catch(() => undefined); return; }
        sentinel = s;
      })
      .catch((e: unknown) => { onError?.(e); })
      .finally(() => { pending = null; });
    return pending;
  };

  const onVisibility = () => { if (doc.visibilityState === 'visible') void acquire(); };

  return {
    supported: Boolean(api),
    held: () => Boolean(sentinel && !sentinel.released),
    start: async () => {
      if (!api || wanted) return;
      wanted = true;
      doc.addEventListener('visibilitychange', onVisibility);
      await acquire();
    },
    stop: async () => {
      if (!wanted) return;
      wanted = false;
      doc.removeEventListener('visibilitychange', onVisibility);
      const s = sentinel;
      sentinel = null;
      if (s && !s.released) await s.release().catch((e: unknown) => onError?.(e));
    },
  };
}
