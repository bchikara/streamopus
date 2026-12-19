import { createHash, createHmac, randomBytes } from 'crypto';

/**
 * A registrant's personal watch link (/watch/<token>). The token is an HMAC of
 * a random per-registrant nonce under a server secret: the database keeps only
 * the nonce and the token's SHA-256, so a copy of the database alone cannot
 * open anyone's link, while the server can rebuild the link for reminders.
 * 32 bytes of MAC, base64url (43 characters). Pure apart from randomness.
 */

export const TOKEN_LENGTH = 43;
const SHAPE = /^[A-Za-z0-9_-]{43}$/;

export const newNonce = (): string => randomBytes(16).toString('base64url');

export function watchToken(secret: string, nonce: string): string {
  return createHmac('sha256', secret).update(`cue-watch-v1:${nonce}`).digest('base64url');
}

export const hashWatchToken = (token: string): string => createHash('sha256').update(token, 'utf8').digest('hex');

/** Refuses anything that is not shaped like a token before it reaches the database. */
export const looksLikeToken = (v: unknown): v is string => typeof v === 'string' && SHAPE.test(v);
