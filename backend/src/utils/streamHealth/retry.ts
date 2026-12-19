import type { FailReason } from './types';

/**
 * When to try a failed destination again. Egress keeps the other
 * destinations going, so one platform failing is retried on its own by
 * removing and re-adding its address (EgressClient.updateStream). Waits grow
 * 5 s, 10 s, 20 s, 40 s, then 60 s, and stop after six tries; a destination
 * that stays live for a minute starts counting from zero again. A refused
 * stream key is never retried by itself: the same key fails the same way.
 */

export const RETRY_DELAYS_MS: ReadonlyArray<number> = [5_000, 10_000, 20_000, 40_000, 60_000, 60_000];
export const STABLE_RESET_MS = 60_000;

export interface RetryState {
  /** Automatic tries made since the destination was last stable. */
  attempts: number;
  /** A try is waiting until this time (ms); null when none is planned. */
  nextAt: number | null;
  /** When it last went live (ms), for the reset. */
  liveSince: number | null;
}

export const NEW_RETRY: RetryState = { attempts: 0, nextAt: null, liveSince: null };

/** Whether a failure of this kind is worth trying again without the host. */
export function autoRetries(reason: FailReason | undefined): boolean {
  return reason !== 'key' && reason !== 'limit';
}

/** The wait before try number `attempt` (0-based); null when the tries are used up. */
export function retryDelay(attempt: number): number | null {
  return attempt >= 0 && attempt < RETRY_DELAYS_MS.length ? RETRY_DELAYS_MS[attempt] : null;
}

/** A destination failed at `now`: plan the next try, unless one is planned or tries are used up. */
export function onFailed(s: RetryState, reason: FailReason | undefined, now: number): RetryState {
  if (s.nextAt !== null || !autoRetries(reason)) return { ...s, liveSince: null };
  const wait = retryDelay(s.attempts);
  return { attempts: s.attempts, nextAt: wait === null ? null : now + wait, liveSince: null };
}

/** It is live at `now`: after a minute live the count starts again. */
export function onLive(s: RetryState, now: number): RetryState {
  const liveSince = s.liveSince ?? now;
  return { attempts: now - liveSince >= STABLE_RESET_MS ? 0 : s.attempts, nextAt: null, liveSince };
}

/** Is a planned try due? */
export function retryDue(s: RetryState, now: number): boolean {
  return s.nextAt !== null && now >= s.nextAt;
}

/** A try was just made (automatic). */
export function onTried(s: RetryState): RetryState {
  return { attempts: s.attempts + 1, nextAt: null, liveSince: null };
}

/** The host pressed Retry: try now and give it a fresh set of automatic tries. */
export function onManualRetry(): RetryState {
  return { ...NEW_RETRY };
}

/** Tries left after this one is used up: the panel says "Gave up after 6 tries". */
export function exhausted(s: RetryState): boolean {
  return s.nextAt === null && s.attempts >= RETRY_DELAYS_MS.length;
}
