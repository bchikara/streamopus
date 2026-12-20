import crypto from 'node:crypto';

/**
 * Review link passwords (tracker collab-link-password), pure parts. Frame.io's
 * share passphrase and Vimeo's review-link password: the owner sets one, a
 * viewer types it once and the browser keeps a short pass. The password is
 * stored as a bcrypt hash only (services/review/linkPassword.ts); the pass is
 * a cookie holding an expiry and an HMAC of link + password version + expiry,
 * so changing or clearing the password ends every pass at once.
 */

export const PASS_MIN = 4;
export const PASS_MAX = 128;
export const PASS_HOURS = 12;
export const PASS_COOKIE_PREFIX = 'cue_rv_';

/** The cookie a link's pass lives in (one per link, so passes for two links never collide). */
export const passCookieName = (shareId: string): string => `${PASS_COOKIE_PREFIX}${shareId}`;

/** The owner's new password: a string within the limits, `null` to clear it, or why it is refused. */
export function readNewPassword(v: unknown): { password: string | null } | { error: string } {
  if (v === null || v === '') return { password: null };
  if (typeof v !== 'string') return { error: 'The password must be text' };
  if (v.length < PASS_MIN) return { error: `Use at least ${PASS_MIN} characters` };
  if (v.length > PASS_MAX) return { error: `Keep it under ${PASS_MAX} characters` };
  return { password: v };
}

const sign = (shareId: string, ver: number, exp: number, secret: string) =>
  crypto.createHmac('sha256', secret).update(`review-pass:${shareId}:${ver}:${exp}`).digest('base64url');

export function makePass(shareId: string, ver: number, now: number, secret: string): { value: string; maxAgeMs: number } {
  const exp = Math.floor(now / 1000) + PASS_HOURS * 3600;
  return { value: `${exp}.${sign(shareId, ver, exp, secret)}`, maxAgeMs: PASS_HOURS * 3600 * 1000 };
}

export function passValid(value: unknown, shareId: string, ver: number, now: number, secret: string): boolean {
  if (typeof value !== 'string' || value.length > 100) return false;
  const [expText, mac] = value.split('.');
  const exp = Number(expText);
  if (!Number.isInteger(exp) || exp * 1000 <= now || !mac) return false;
  const want = Buffer.from(sign(shareId, ver, exp, secret));
  const got = Buffer.from(mac);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

/** One cookie's value from a raw Cookie header (the socket handshake has no cookie parser). */
export function cookieFrom(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return undefined; }
    }
  }
  return undefined;
}
