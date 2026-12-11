import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { env } from '../../config/env';

/**
 * The two-step cookies, all httpOnly, secure and host-only on the API (like
 * the refresh cookie, docs/security/COOKIE_DOMAIN_REVIEW.md):
 * - `cue_2fa`: a sign-in waiting for its code (10 min), only sent to /api/auth/two-step.
 * - `cue_2fa_trust`: "Remember this device" (30 days), sent to the sign-in routes under /api.
 * - `cue_device`: a random id for this browser, so a sign-in from a new device can be told apart (2 years).
 * Only SHA-256 of each value is stored.
 */

export const CHALLENGE_COOKIE = 'cue_2fa';
export const CHALLENGE_PATH = '/api/auth/two-step';
export const TRUST_COOKIE = 'cue_2fa_trust';
export const DEVICE_COOKIE = 'cue_device';
const WIDE_PATH = '/api';
const DEVICE_MS = 2 * 365 * 24 * 60 * 60 * 1000;

const sameSite = () => (env.NODE_ENV === 'production' ? 'strict' : 'none') as 'strict' | 'none';
const base = (path: string) => ({ httpOnly: true, secure: true, sameSite: sameSite(), path }) as const;

export const sha = (v: string): string => crypto.createHash('sha256').update(v).digest('hex');
export const newToken = (): string => crypto.randomBytes(32).toString('base64url');

export function readCookie(req: Request, name: string): string | null {
  const v: unknown = req.cookies?.[name];
  return typeof v === 'string' && v.length >= 20 && v.length <= 100 ? v : null;
}

export function setChallengeCookie(res: Response, token: string, ms: number): void {
  res.cookie(CHALLENGE_COOKIE, token, { ...base(CHALLENGE_PATH), maxAge: ms });
}
export function clearChallengeCookie(res: Response): void {
  res.clearCookie(CHALLENGE_COOKIE, base(CHALLENGE_PATH));
}

export function setTrustCookie(res: Response, token: string, ms: number): void {
  res.cookie(TRUST_COOKIE, token, { ...base(WIDE_PATH), maxAge: ms });
}

/** This browser's device id, made on first sign-in. */
export function deviceIdOf(req: Request, res: Response): string {
  const had = readCookie(req, DEVICE_COOKIE);
  if (had) return had;
  const made = newToken();
  res.cookie(DEVICE_COOKIE, made, { ...base(WIDE_PATH), maxAge: DEVICE_MS });
  return made;
}
