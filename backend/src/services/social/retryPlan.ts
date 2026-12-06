import { isSocialError, SocialError } from './types';

/**
 * What the publish queue does after a failed turn (pure, pinned by the
 * checks): a dropped connection or a 5xx tries again with growing waits
 * (1, 2, 4, 8 min), an upload session that ended starts over, YouTube's
 * quota holds the post until the Pacific-time reset (Meta's rate and
 * posting limits until the time Meta gives). Lost access (the token expired
 * or was revoked and could not be refreshed) is never retried: the post is
 * held until the person reconnects the account (Buffer's and Later's
 * pattern: the queue pauses, nothing is dropped). A refusal by the platform
 * (its rules, the video, the words) is never retried either: it stops with
 * the reason in plain words.
 */

export const MAX_ATTEMPTS = 5;

/** Why a post stopped, as the person sees it: per post and per platform. */
export type FailureKind = 'reconnect' | 'policy' | 'gave-up';

export type Plan =
  | { action: 'retry'; delayMs: number; message: string; clearSession: boolean }
  | { action: 'wait'; delayMs: number; message: string }
  | { action: 'hold'; message: string; code: string }
  | { action: 'fail'; message: string; kind: FailureKind; code: string };

/** What to do after a failed turn. `scale` shortens the retry waits in tests only (env SOCIAL_RETRY_SCALE). */
export function planFailure(error: unknown, attempts: number, now = Date.now(), scale = 1): Plan {
  const e = isSocialError(error) ? error : new SocialError('transient', 'Something went wrong while sending the video. Cue will try again.');
  if (e.kind === 'quota') {
    const at = (error as { retryAt?: Date }).retryAt;
    return { action: 'wait', delayMs: Math.max(60_000, (at?.getTime() ?? now + 3600_000) - now), message: e.message };
  }
  // 'auth' here means the platform refused the token even after a refresh (tokens.ts withToken already refreshed once).
  if (e.kind === 'reconnect' || e.kind === 'auth') return { action: 'hold', message: e.message, code: e.reason || e.kind };
  if (e.kind === 'fatal') return { action: 'fail', message: e.message, kind: 'policy', code: e.reason };
  if (attempts >= MAX_ATTEMPTS) {
    return { action: 'fail', message: `${e.message.replace(/ Cue will .*$/, '')} Cue tried ${MAX_ATTEMPTS} times; press Try again to send it once more.`, kind: 'gave-up', code: e.reason };
  }
  return { action: 'retry', delayMs: Math.round(60_000 * 2 ** (attempts - 1) * scale), message: e.message, clearSession: e.kind === 'expired' };
}
