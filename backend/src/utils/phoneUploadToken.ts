import crypto from 'node:crypto';

/**
 * "From your phone" links (services/phoneUpload.ts). Scanning the QR code in
 * Add recordings opens /u/<token> on a phone with no sign-in; the token lets
 * that page add files to one show for 30 minutes, until the owner turns it off.
 * 128 random bits keep the link short enough to type; only a SHA-256 of it is
 * stored, so a leaked database cannot be used to upload. Pure; checked by
 * __checks__/phone-upload-token.check.ts.
 */

/** base64url of 16 random bytes is 22 characters. */
const TOKEN_RE = /^[A-Za-z0-9_-]{22}$/;

export const PHONE_LINK_MINUTES = 30;
const MINUTE_MS = 60_000;

export const newPhoneToken = (): { token: string; hash: string } => {
  const token = crypto.randomBytes(16).toString('base64url');
  return { token, hash: hashPhoneToken(token) };
};

export const hashPhoneToken = (token: string): string => crypto.createHash('sha256').update(`phone-upload:${token}`).digest('hex');

/** Only strings shaped like a token reach the database (never an operator object). */
export const looksLikePhoneToken = (v: unknown): v is string => typeof v === 'string' && TOKEN_RE.test(v);

export const phoneLinkExpiry = (now: number): Date => new Date(now + PHONE_LINK_MINUTES * MINUTE_MS);

export type PhoneLinkState = 'open' | 'expired' | 'revoked';

/** Whether the link still adds files. Turned off wins over expired. */
export function phoneLinkState(link: { revokedAt?: Date | null; expiresAt: Date }, now: number): PhoneLinkState {
  if (link.revokedAt) return 'revoked';
  return link.expiresAt.getTime() <= now ? 'expired' : 'open';
}

/** What the phone sees for a link it cannot use, in one calm line. */
export const PHONE_LINK_CLOSED = 'This upload link has expired or was turned off. Scan the new code on your computer.';
