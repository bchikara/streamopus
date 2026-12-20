import type { Response } from 'express';
import { env } from '../../config/env';
import { ShareLink } from '../../models/ShareLink';
import { redisWindowHit } from '../../middleware/rateLimitStore';
import { logger } from '../../utils/logger';
import { hashPassword, verifyPassword } from '../passwordHash';
import { cookieFrom, makePass, passCookieName, passValid } from '../../utils/reviewPass';
import { closeLinkSockets } from './commentPush';

/**
 * Review link passwords (tracker collab-link-password; rules in
 * utils/reviewPass.ts). Hashed with the account passwords' bcrypt
 * (services/passwordHash.ts). Tries are limited per connection and link
 * (middleware/rateLimit.ts reviewUnlockLimiter) AND per link across every
 * connection (LINK_TRIES an hour, Redis), so many addresses cannot guess
 * together. Changing or clearing a password ends every pass and closes the
 * link's open pages.
 */

export const LINK_TRIES_PER_HOUR = 60;

interface Locked { _id: unknown; passHash?: string | null; passVer?: number }

/** True when the link has no password, or the request carries a valid pass for its current one. */
export function reviewPassOk(share: Locked, cookieHeader: string | undefined, now = Date.now()): boolean {
  if (!share.passHash) return true;
  const id = String(share._id);
  return passValid(cookieFrom(cookieHeader, passCookieName(id)), id, share.passVer ?? 0, now, env.JWT_SECRET);
}

/** Sets (string) or clears (null) the password; passes for the old one stop at once. */
export async function setLinkPassword(shareId: unknown, password: string | null): Promise<void> {
  const update = password
    ? { $set: { passHash: await hashPassword(password) }, $inc: { passVer: 1 } }
    : { $unset: { passHash: 1 }, $inc: { passVer: 1 } };
  await ShareLink.updateOne({ _id: shareId }, update);
  closeLinkSockets(String(shareId), 'password');
}

export type UnlockResult = 'ok' | 'wrong' | 'busy' | 'none';

/** Checks a typed password; on success sets the pass cookie on `res`. */
export async function unlockLink(share: Locked, typed: unknown, res: Response, now = Date.now()): Promise<UnlockResult> {
  if (!share.passHash) return 'none';
  const id = String(share._id);
  try {
    if ((await redisWindowHit(`rl:review-pass:${id}`, 3600_000)).count > LINK_TRIES_PER_HOUR) return 'busy';
  } catch (error) {
    logger.debug('review pass: link counter unavailable', { error: (error as Error).message });
  }
  if (typeof typed !== 'string' || !typed || typed.length > 200 || !(await verifyPassword(typed, share.passHash))) return 'wrong';
  const pass = makePass(id, share.passVer ?? 0, now, env.JWT_SECRET);
  const prod = env.NODE_ENV === 'production';
  res.cookie(passCookieName(id), pass.value, { httpOnly: true, secure: true, sameSite: prod ? 'lax' : 'none', path: '/', maxAge: pass.maxAgeMs });
  return 'ok';
}
