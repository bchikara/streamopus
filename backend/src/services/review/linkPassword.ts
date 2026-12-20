import type { Response } from 'express';
import { env } from '../../config/env';
import { ShareLink } from '../../models/ShareLink';
import { redisWindowHit, redisWindowPeek } from '../../middleware/rateLimitStore';
import { groupHashOf } from './reviewAdmission';
import { logger } from '../../utils/logger';
import { hashPassword, verifyPassword } from '../passwordHash';
import { cookieFrom, makePass, passCookieName, passValid } from '../../utils/reviewPass';
import { closeLinkSockets } from './commentPush';

/**
 * Review link passwords (tracker collab-link-password; rules in
 * utils/reviewPass.ts). Hashed with the account passwords' bcrypt
 * (services/passwordHash.ts). Tries are limited per connection and link
 * (middleware/rateLimit.ts reviewUnlockLimiter), and failed tries per link
 * and network group plus a per-link backstop (mayTry below), so many
 * addresses cannot guess together and nobody can lock real reviewers out. Changing or clearing a password ends every pass and closes the
 * link's open pages.
 */

/** Failed tries an hour per link and network group (/24, /64), and per link from everywhere. */
export const PASS_LIMITS = { group: 10, link: 200 };
const HOUR_MS = 3600_000;

/** Checks lower the limits (each failed try costs a bcrypt compare); never called by the app. */
export function setPassLimitsForChecks(next: { group: number; link: number } | null): void {
  Object.assign(PASS_LIMITS, next ?? { group: 10, link: 200 });
}

const failKeys = (shareId: string, ip: string) => ({ group: `rl:review-pass-fail:${shareId}:${groupHashOf(shareId, ip)}`, link: `rl:review-pass-fail:${shareId}` });

/**
 * May this network try now? Only FAILED tries count (security review
 * 2026-12-20), so nobody can lock real reviewers out by guessing:
 * - a group with PASS_LIMITS.group failures this hour waits;
 * - past PASS_LIMITS.link failures on the link from everywhere (brute-force
 *   backstop), a group that already failed this hour waits too, while a group
 *   with no failure still gets its try, so a reviewer typing the right
 *   password first time always gets in.
 */
async function mayTry(keys: { group: string; link: string }): Promise<boolean> {
  try {
    const mine = await redisWindowPeek(keys.group);
    if (mine >= PASS_LIMITS.group) return false;
    return mine === 0 || (await redisWindowPeek(keys.link)) < PASS_LIMITS.link;
  } catch (error) {
    logger.debug('review pass: counters unavailable', { error: (error as Error).message });
    return true;
  }
}

async function countFailure(keys: { group: string; link: string }): Promise<void> {
  try { await Promise.all([redisWindowHit(keys.group, HOUR_MS), redisWindowHit(keys.link, HOUR_MS)]); } catch (error) {
    logger.debug('review pass: counters unavailable', { error: (error as Error).message });
  }
}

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

/** Checks a typed password from `ip`; on success sets the pass cookie on `res`. */
export async function unlockLink(share: Locked, typed: unknown, ip: string, res: Response, now = Date.now()): Promise<UnlockResult> {
  if (!share.passHash) return 'none';
  const id = String(share._id);
  const keys = failKeys(id, ip);
  if (!(await mayTry(keys))) return 'busy';
  if (typeof typed !== 'string' || !typed || typed.length > 200 || !(await verifyPassword(typed, share.passHash))) {
    await countFailure(keys);
    return 'wrong';
  }
  const pass = makePass(id, share.passVer ?? 0, now, env.JWT_SECRET);
  const prod = env.NODE_ENV === 'production';
  res.cookie(passCookieName(id), pass.value, { httpOnly: true, secure: true, sameSite: prod ? 'lax' : 'none', path: '/', maxAge: pass.maxAgeMs });
  return 'ok';
}
