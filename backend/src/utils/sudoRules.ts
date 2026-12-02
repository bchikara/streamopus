import { createHmac, timingSafeEqual } from 'crypto';
import { REAUTH_WINDOW_MS } from './authRules';

/**
 * Sudo mode for Settings > Developer (GitHub's pattern: an action that mints
 * a secret asks who you are once, then not again for a short while).
 * Allowed when the person signed in within REAUTH_WINDOW_MS, or typed their
 * password now, or holds a sudo pass from typing it in the last
 * SUDO_WINDOW_MS. Accounts without a password (Google or GitHub only) cannot
 * type one: they sign in again. The pass is an httpOnly cookie on
 * /api/developer only: `<userId>.<expires ms>.<hmac>`, bound to the account,
 * useless without that account's own sign-in. Pure; middleware/requireSudo.ts
 * applies it.
 */

export const SUDO_WINDOW_MS = REAUTH_WINDOW_MS;
export const SUDO_COOKIE = 'cue_sudo';
export const SUDO_PATH = '/api/developer';

export type SudoReason = 'password-needed' | 'password' | 'recent-sign-in';
export type SudoVerdict = { ok: true; grant: boolean } | { ok: false; reason: SudoReason };

const mac = (secret: string, body: string): string => createHmac('sha256', `sudo:${secret}`).update(body).digest('base64url');

export function sudoPass(userId: string, now: number, secret: string): string {
  const body = `${userId}.${now + SUDO_WINDOW_MS}`;
  return `${body}.${mac(secret, body)}`;
}

/** A pass for this account that has not run out (and does not claim to last longer than a window). */
export function sudoPassValid(raw: unknown, userId: string, now: number, secret: string): boolean {
  if (typeof raw !== 'string' || raw.length > 200) return false;
  const [uid, exp, sig] = raw.split('.');
  const until = Number(exp);
  if (uid !== userId || !Number.isFinite(until) || until <= now || until > now + SUDO_WINDOW_MS || !sig) return false;
  const want = Buffer.from(mac(secret, `${uid}.${exp}`));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}

/**
 * The decision. `grant` says a password was typed now, so a pass is handed
 * out. With a password the account may also pass by a fresh sign-in.
 */
export function sudoVerdict(o: { hasPassword: boolean; passwordGiven: boolean; passwordOk: boolean; passValid: boolean; authAtMs?: number; now: number }): SudoVerdict {
  if (o.passValid) return { ok: true, grant: false };
  if (o.hasPassword && o.passwordGiven) return o.passwordOk ? { ok: true, grant: true } : { ok: false, reason: 'password' };
  const fresh = o.authAtMs !== undefined && o.now - o.authAtMs <= REAUTH_WINDOW_MS && o.authAtMs <= o.now + 60_000;
  if (fresh) return { ok: true, grant: false };
  return { ok: false, reason: o.hasPassword ? 'password-needed' : 'recent-sign-in' };
}

export const SUDO_MESSAGES: Record<SudoReason, string> = {
  'password-needed': 'Confirm it is you: enter your password.',
  password: 'That password is not right.',
  'recent-sign-in': 'For your safety, sign in again, then try this within 10 minutes.',
};
