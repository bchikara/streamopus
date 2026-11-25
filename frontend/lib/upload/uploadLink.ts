import type { FailureKind } from './retry';

/**
 * Is this browser able to upload right now? One answer shared by every
 * recording upload, from two sources: the browser's own online/offline events
 * (navigator.onLine, which can lie in both directions) and what the uploads
 * themselves see (a request that got no answer at all). Pure apart from the
 * injected timer, so lib/recording/__checks__/offline-upload.check.mjs drives it.
 *
 *   online    the last request got an answer
 *   retrying  a request failed for a network reason; backing off
 *   offline   the browser says offline, or requests keep getting no answer
 */

export type LinkState = 'online' | 'retrying' | 'offline';

/** Requests that got no answer in a row before we call it offline even when the browser says online. */
export const OFFLINE_AFTER_FAILURES = 2;

export interface LinkTimer {
  set: (fn: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
}

const REAL_TIMER: LinkTimer = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export class UploadLink {
  private browserOnline: boolean;
  private failures = 0;
  private readonly timer: LinkTimer;
  private readonly listeners = new Set<(state: LinkState) => void>();
  /** Sleepers and online-waiters woken early when the network comes back. */
  private readonly wakers = new Set<() => void>();
  private last: LinkState;

  constructor(browserOnline = true, timer: LinkTimer = REAL_TIMER) {
    this.browserOnline = browserOnline;
    this.timer = timer;
    this.last = this.state();
  }

  state(): LinkState {
    if (!this.browserOnline || this.failures >= OFFLINE_AFTER_FAILURES) return 'offline';
    return this.failures > 0 ? 'retrying' : 'online';
  }

  setBrowserOnline(online: boolean): void {
    const cameBack = online && !this.browserOnline;
    this.browserOnline = online;
    // The browser says the network is back: let every waiting upload try at once instead of finishing its backoff.
    if (cameBack) this.wakeAll();
    this.emit();
  }

  /** A request failed. Only `network` (no answer) and `retry` (server briefly unwell) count against the link. */
  reportFailure(kind: FailureKind): void {
    if (kind !== 'network' && kind !== 'retry') return;
    this.failures++;
    this.emit();
  }

  reportSuccess(): void {
    if (this.failures === 0) return;
    this.failures = 0;
    this.emit();
  }

  /** Waits `ms`, or less when the browser comes back online meanwhile. */
  sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const finish = () => { this.timer.clear(handle); this.wakers.delete(finish); resolve(); };
      const handle = this.timer.set(finish, ms);
      this.wakers.add(finish);
    });
  }

  /** Resolves once the browser says it is online (at once when it already does). */
  waitOnline(): Promise<void> {
    if (this.browserOnline) return Promise.resolve();
    return new Promise((resolve) => {
      const finish = () => { if (!this.browserOnline) return; this.wakers.delete(finish); resolve(); };
      this.wakers.add(finish);
    });
  }

  onChange(listener: (state: LinkState) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private wakeAll(): void {
    Array.from(this.wakers).forEach((wake) => wake());
  }

  private emit(): void {
    const now = this.state();
    if (now === this.last) return;
    this.last = now;
    this.listeners.forEach((l) => l(now));
  }
}

let shared: UploadLink | null = null;

/** The browser's one link, following its online/offline events. */
export function browserUploadLink(): UploadLink {
  if (shared) return shared;
  const hasWindow = typeof window !== 'undefined' && typeof window.addEventListener === 'function';
  const online = typeof navigator === 'undefined' || navigator.onLine !== false;
  const link = new UploadLink(online);
  if (hasWindow) {
    window.addEventListener('online', () => link.setBrowserOnline(true));
    window.addEventListener('offline', () => link.setBrowserOnline(false));
  }
  shared = link;
  return link;
}
