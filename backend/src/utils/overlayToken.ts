import { createHash, randomBytes, timingSafeEqual } from 'crypto';

/**
 * The secret in an overlay link (/overlay/<token>): 32 random bytes, written
 * base64url (43 characters, 256 bits, never guessable). The database keeps
 * only its SHA-256 for lookup, plus a sealed copy (utils/secretBox) so the
 * owner can copy the same link again; the token itself is never logged.
 * Pure, so a check can run it with nothing started (__checks__/overlay-link.check.ts).
 */

export const OVERLAY_TOKEN_BYTES = 32;
const SHAPE = /^[A-Za-z0-9_-]{43}$/;

export function newOverlayToken(): string {
  return randomBytes(OVERLAY_TOKEN_BYTES).toString('base64url');
}

/** Only strings that could be a token reach the database; anything else is a plain "not found". */
export function isOverlayTokenShape(value: unknown): value is string {
  return typeof value === 'string' && SHAPE.test(value);
}

export function hashOverlayToken(token: string): string {
  return createHash('sha256').update(`cue-overlay:${token}`).digest('hex');
}

/** Constant-time comparison of two stored hashes (hex). */
export function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

/** The socket.io room an overlay page listens in: per token, so a revoked link's pages can be dropped at once. */
export const overlayRoom = (hash: string): string => `overlay:${hash}`;
