import crypto from 'node:crypto';

/**
 * Review links (services/review/shares.ts). The link carries a random 256-bit
 * token; the database keeps its SHA-256 for lookup (a leaked dump cannot open
 * a link) plus a sealed copy (utils/secretBox) so the owner can copy the link
 * again later, the way Frame.io and Descript show a share link at any time.
 *
 * A reviewer without an account is known by a random key their browser keeps
 * (localStorage) and sends as X-Reviewer-Key; only a hash of it, scoped to the
 * link, is stored on their comments, so it lets them remove their own comment
 * and nothing else. Pure; checked by __checks__/review-token.check.ts.
 */

/** base64url of 32 random bytes is 43 characters. */
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
/** Reviewer keys are made by the browser: 32 to 128 url-safe characters. */
const KEY_RE = /^[A-Za-z0-9_-]{32,128}$/;

export const REVIEW_EXPIRY_DAYS = [1, 7, 30] as const;
/** A revoked or expired link is deleted this long after it stopped working (comments stay with the take or edit). */
export const DEAD_LINK_KEEP_DAYS = 30;
const DAY_MS = 24 * 3600 * 1000;

export const newReviewToken = (): { token: string; hash: string } => {
  const token = crypto.randomBytes(32).toString('base64url');
  return { token, hash: hashReviewToken(token) };
};

export const hashReviewToken = (token: string): string => crypto.createHash('sha256').update(`review:${token}`).digest('hex');

/** Only strings shaped like a token reach the database. */
export const looksLikeToken = (v: unknown): v is string => typeof v === 'string' && TOKEN_RE.test(v);

/** The stored id of a reviewer for one link, or null when the key is missing or malformed. */
export function reviewerIdOf(key: unknown, shareId: string): string | null {
  if (typeof key !== 'string' || !KEY_RE.test(key)) return null;
  return crypto.createHash('sha256').update(`reviewer:${shareId}:${key}`).digest('hex').slice(0, 40);
}

export type LinkState = 'open' | 'expired' | 'revoked';

export interface LinkTimes { revokedAt?: Date | null; expiresAt?: Date | null }

/** Whether a link still opens. Revoked wins over expired. */
export function linkState(link: LinkTimes, now: number): LinkState {
  if (link.revokedAt) return 'revoked';
  if (link.expiresAt && link.expiresAt.getTime() <= now) return 'expired';
  return 'open';
}

/** The expiry asked for: one of REVIEW_EXPIRY_DAYS days from now, or none (null). Undefined when the value is not allowed. */
export function expiryFrom(days: unknown, now: number): Date | null | undefined {
  if (days === null || days === undefined || days === 0 || days === 'never') return null;
  const n = typeof days === 'number' ? days : Number.NaN;
  if (!(REVIEW_EXPIRY_DAYS as readonly number[]).includes(n)) return undefined;
  return new Date(now + n * DAY_MS);
}

/** When the database may drop a link: DEAD_LINK_KEEP_DAYS after it was revoked or expired; null while it works with no end. */
export function purgeAtOf(link: LinkTimes): Date | null {
  const ended = link.revokedAt ?? link.expiresAt ?? null;
  return ended ? new Date(ended.getTime() + DEAD_LINK_KEEP_DAYS * DAY_MS) : null;
}

/** A name a reviewer typed: one line, 1..60 characters; null when there is nothing usable. */
export function cleanReviewerName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const name = v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  return name.length > 0 ? name : null;
}
