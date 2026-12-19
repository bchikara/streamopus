import { apiOrigin } from '@/lib/api-config';
import { logger } from '@/lib/logger';

/**
 * Whether Cue's API can be reached, for the whole app. Learned from real
 * traffic: a request to the API that fails at the network level (no answer
 * at all, or a gateway saying the server is gone) marks it down; any answer
 * marks it up. While down, `/health` is probed with backoff (2 s doubling to
 * 30 s), and at once when the browser comes back online or the tab is shown.
 *
 * One app-wide signal, so pages show a single quiet banner instead of a red
 * box per panel, and every list refreshes by itself when Cue is back
 * (Linear and Notion behave this way offline).
 */

type Listener = (up: boolean) => void;

const listeners = new Set<Listener>();
let up = true;
let timer = 0;
let delay = 2000;
let probing = false;
let nativeFetch: typeof fetch | null = null;

const MAX_DELAY = 30_000;

export const isReachable = (): boolean => up;

export function onReachability(fn: Listener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

function set(next: boolean): void {
  if (next === up) return;
  up = next;
  if (next) { window.clearTimeout(timer); delay = 2000; }
  else scheduleProbe();
  listeners.forEach((fn) => fn(next));
}

function scheduleProbe(): void {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void probe(), delay);
  delay = Math.min(MAX_DELAY, delay * 2);
}

/** Asks the server's health check once. Keeps probing while it does not answer. */
async function probe(): Promise<void> {
  if (probing || typeof window === 'undefined') return;
  probing = true;
  try {
    const res = await (nativeFetch ?? fetch)(`${apiOrigin()}/health`, { cache: 'no-store', credentials: 'omit' });
    // Any answer from the server itself means it is reachable, even a degraded health report.
    if (res.status === 502 || res.status === 504) throw new Error(`gateway ${res.status}`);
    set(true);
  } catch {
    if (!up) scheduleProbe();
  } finally {
    probing = false;
  }
}

/** "Retry now": probe immediately and restart the backoff. */
export function retryNow(): void {
  delay = 2000;
  void probe();
}

/** A request to the API got no answer. */
export function reportUnreachable(): void {
  if (typeof window !== 'undefined') set(false);
}

/** A request to the API was answered. */
export function reportReachable(): void {
  if (typeof window !== 'undefined') set(true);
}

function isAbort(e: unknown): boolean {
  return e instanceof DOMException && e.name === 'AbortError';
}

/** Watches API traffic and browser online/offline events. Returns the undo. */
export function startReachabilityWatch(): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const original = window.fetch.bind(window);
  nativeFetch = original;
  const origin = apiOrigin();
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith(origin)) return original(input, init);
    try {
      const res = await original(input, init);
      if (res.status === 502 || res.status === 504) reportUnreachable();
      else reportReachable();
      return res;
    } catch (e) {
      if (!isAbort(e) && !init?.signal?.aborted) {
        logger.warn('Cue API unreachable', url);
        reportUnreachable();
      }
      throw e;
    }
  };
  const onOnline = () => retryNow();
  const onOffline = () => reportUnreachable();
  const onShow = () => { if (!up && document.visibilityState === 'visible') retryNow(); };
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);
  document.addEventListener('visibilitychange', onShow);
  return () => {
    window.fetch = original;
    nativeFetch = null;
    window.clearTimeout(timer);
    window.removeEventListener('online', onOnline);
    window.removeEventListener('offline', onOffline);
    document.removeEventListener('visibilitychange', onShow);
  };
}
