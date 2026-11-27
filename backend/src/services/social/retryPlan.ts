import { isSocialError, SocialError } from './types';

/**
 * What the publish queue does after a failed turn (pure, pinned by the
 * checks): a dropped connection or a 5xx tries again with growing waits
 * (1, 2, 4, 8 min), an upload session that ended starts over, YouTube's
 * quota holds the post until the Pacific-time reset (Meta's rate and
 * posting limits until the time Meta gives), anything else stops
 * with the reason in plain words.
 */

export const MAX_ATTEMPTS = 5;

export type Plan =
  | { action: 'retry'; delayMs: number; message: string; clearSession: boolean }
  | { action: 'wait'; delayMs: number; message: string }
  | { action: 'fail'; message: string };

/** What to do after a failed turn (pure, so the checks can pin it). */
export function planFailure(error: unknown, attempts: number, now = Date.now()): Plan {
  const e = isSocialError(error) ? error : new SocialError('transient', 'Something went wrong while sending the video. Cue will try again.');
  if (e.kind === 'quota') {
    const at = (error as { retryAt?: Date }).retryAt;
    return { action: 'wait', delayMs: Math.max(60_000, (at?.getTime() ?? now + 3600_000) - now), message: e.message };
  }
  if (e.kind === 'fatal' || e.kind === 'reconnect') return { action: 'fail', message: e.message };
  if (attempts >= MAX_ATTEMPTS) return { action: 'fail', message: `${e.message.replace(/ Cue will .*$/, '')} Cue tried ${MAX_ATTEMPTS} times; press Try again to send it once more.` };
  return { action: 'retry', delayMs: 60_000 * 2 ** (attempts - 1), message: e.message, clearSession: e.kind === 'expired' };
}

