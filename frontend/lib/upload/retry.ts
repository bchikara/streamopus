/**
 * Retrying one request of an upload (a part, its address, its receipt) when
 * the network drops or the server is briefly unwell: exponential backoff with
 * jitter, a wait for the browser to come back online that does not use up
 * tries, and a stop as soon as the upload is paused or cancelled. Pure apart
 * from the injected sleep and online wait, so lib/upload/__checks__ runs it.
 */

export interface Backoff { baseMs: number; maxMs: number; factor: number; jitter: number }

/** Parts: 1 s, 2 s, 4 s ... up to 30 s, each +-25%. */
export const PART_BACKOFF: Backoff = { baseMs: 1000, maxMs: 30_000, factor: 2, jitter: 0.25 };
/** Tries per request before the file shows "stopped" with a Retry button (about 1.5 min of backoff). */
export const PART_ATTEMPTS = 8;

/** Wait before try `attempt + 1` (attempt 0 is the first failure). `random` in [0, 1). */
export function backoffDelay(attempt: number, b: Backoff = PART_BACKOFF, random: () => number = Math.random): number {
  const raw = Math.min(b.maxMs, b.baseMs * b.factor ** Math.max(0, attempt));
  const spread = raw * b.jitter * (random() * 2 - 1);
  return Math.max(0, Math.round(raw + spread));
}

/**
 * What a failure means: `network` (no answer at all), `retry` (server busy or
 * briefly failing), `gone` (the upload no longer exists there), `fatal`
 * (refused: do not try again).
 */
export type FailureKind = 'network' | 'retry' | 'gone' | 'fatal';

export function classifyStatus(status: number | undefined): FailureKind {
  if (status === undefined || status === 0) return 'network';
  if (status === 404) return 'gone';
  if (status === 408 || status === 425 || status === 429 || status >= 500) return 'retry';
  return 'fatal';
}

/** An error that carries the HTTP status it came from (undefined: no answer). */
export class HttpFailure extends Error {
  readonly status: number | undefined;
  constructor(message: string, status: number | undefined) { super(message); this.status = status; }
}

/** Thrown when the caller stopped the work (pause, cancel): never retried. */
export class Stopped extends Error {
  constructor() { super('Stopped'); }
}

export function classifyError(e: unknown): FailureKind {
  if (e instanceof Stopped) return 'fatal';
  if (e instanceof HttpFailure) return classifyStatus(e.status);
  // fetch rejects with a TypeError when there is no answer at all.
  if (e instanceof TypeError) return 'network';
  return 'fatal';
}

export interface RetryEnv {
  sleep: (ms: number) => Promise<void>;
  /** Resolves when the browser is online (at once when it already is). */
  waitOnline: () => Promise<void>;
  /** True once paused or cancelled: the next step throws Stopped. */
  stopped: () => boolean;
  attempts?: number;
  backoff?: Backoff;
  random?: () => number;
  /** Told before each wait, for logs and the tray ("reconnecting"). */
  onRetry?: (attempt: number, delayMs: number, e: unknown) => void;
}

/** Runs `fn` until it succeeds, fails for good, runs out of tries, or the work is stopped. */
export async function withRetry<T>(fn: (attempt: number) => Promise<T>, env: RetryEnv): Promise<T> {
  const attempts = env.attempts ?? PART_ATTEMPTS;
  for (let attempt = 0; ; attempt++) {
    if (env.stopped()) throw new Stopped();
    try {
      return await fn(attempt);
    } catch (e) {
      if (env.stopped()) throw new Stopped();
      const kind = classifyError(e);
      if (kind === 'fatal' || kind === 'gone' || attempt + 1 >= attempts) throw e;
      const delay = backoffDelay(attempt, env.backoff, env.random);
      env.onRetry?.(attempt, delay, e);
      await env.sleep(delay);
      // Offline: wait for the network without using up tries.
      if (kind === 'network') await env.waitOnline();
    }
  }
}

/** The browser's own sleep and online wait. */
export function browserRetryEnv(stopped: () => boolean): RetryEnv {
  return {
    stopped,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    waitOnline: () => new Promise((r) => {
      if (typeof navigator === 'undefined' || navigator.onLine) { r(); return; }
      const on = () => { window.removeEventListener('online', on); r(); };
      window.addEventListener('online', on);
    }),
  };
}
