import crypto from 'node:crypto';
import type { Response } from 'express';
import { env } from '../../config/env';
import { ShareLink } from '../../models/ShareLink';
import { claimOnce, releaseWindows, reserveWindows } from '../../middleware/rateLimitStore';
import { ipGroup } from './reviewAdmission';
import { logger } from '../../utils/logger';
import { hashPassword, verifyPassword } from '../passwordHash';
import { notify } from '../notify';
import { cookieFrom, makePass, passCookieName, passValid } from '../../utils/reviewPass';
import { closeLinkSockets } from './commentPush';

/**
 * Review link passwords (tracker collab-link-password; rules in
 * utils/reviewPass.ts). Hashed with the account passwords' bcrypt
 * (services/passwordHash.ts). Changing or clearing a password ends every
 * pass and closes the link's open pages.
 *
 * Guessing (security review 2026-12-20): besides the per-connection limiter
 * (middleware/reviewLimits.ts reviewUnlockLimiter), every try RESERVES one unit
 * on two Redis windows before bcrypt runs, atomically (one Lua script, so
 * concurrent tries cannot all slip past a check): its network group (IPv4
 * /24, IPv6 /48, as an HMAC per link) and the whole link. A try is refused
 * when either is full; a right password gives both units back, so only
 * failures stay counted and a reviewer who types it right never uses up
 * anything. The link window is absolute: past PASS_LIMITS.link failures in
 * the hour, password entry on that link is paused for everyone and the owner
 * is told once; the windows are per password version, so changing the
 * password reopens it at once. Redis unreadable = refused (fails closed, no memory fallback).
 */

/** Failed tries an hour per link and network group, and per link from everywhere. */
export const PASS_LIMITS = { group: 10, link: 200 };
const HOUR_MS = 3600_000;

/** Checks lower the limits (each failed try costs a bcrypt compare); never called by the app. */
export function setPassLimitsForChecks(next: { group: number; link: number } | null): void {
  Object.assign(PASS_LIMITS, next ?? { group: 10, link: 200 });
}

/** IPv4 /24, IPv6 /48 (one site often holds a whole /48), IPv4-mapped IPv6 as IPv4. */
export function passGroup(ip: string): string {
  const g = ipGroup(ip);
  if (!g.endsWith('::/64')) return g;
  return `${g.slice(0, -'::/64'.length).split(':').slice(0, 3).join(':')}::/48`;
}

const groupHash = (shareId: string, ip: string): string =>
  crypto.createHmac('sha256', env.JWT_SECRET).update(`review-pass:${shareId}:${passGroup(ip)}`).digest('hex').slice(0, 32);

/** Per password version: a new password starts fresh windows, so the owner reopens a locked link by changing it. */
const failKeys = (shareId: string, ver: number, ip: string): [string, string] => [`rl:review-pass-fail:${shareId}:v${ver}:${groupHash(shareId, ip)}`, `rl:review-pass-fail:${shareId}:v${ver}`];

interface Locked { _id: unknown; ownerId?: unknown; passHash?: string | null; passVer?: number }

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

/** 'busy': this network waits; 'locked': password entry on the link is paused for the hour. */
export type UnlockResult = 'ok' | 'wrong' | 'busy' | 'locked' | 'none';

/** Tells the owner once per window that password entry on their link was paused. Never throws. */
async function tellOwnerLocked(share: Locked): Promise<void> {
  try {
    if (!share.ownerId || !(await claimOnce(`rl:review-pass-locked:${String(share._id)}:v${share.passVer ?? 0}`, HOUR_MS))) return;
    await notify(String(share.ownerId), 'review_link_locked', {
      title: 'Password entry on a review link is paused',
      body: `Someone tried more than ${PASS_LIMITS.link} wrong passwords on one of your review links in an hour. Nobody can enter a password there for an hour. Change the password to reopen it now (share the new one only with your reviewers), or turn the link off.`,
    });
  } catch (error) {
    logger.warn('Review link lock notice failed', { error: (error as Error).message });
  }
}

/** Checks a typed password from `ip`; on success sets the pass cookie on `res`. */
export async function unlockLink(share: Locked, typed: unknown, ip: string, res: Response, now = Date.now()): Promise<UnlockResult> {
  if (!share.passHash) return 'none';
  const id = String(share._id);
  const keys = failKeys(id, share.passVer ?? 0, ip);
  let full: number;
  try {
    full = await reserveWindows(keys, [PASS_LIMITS.group, PASS_LIMITS.link], HOUR_MS);
  } catch (error) {
    logger.warn('Review password refused: limiter unavailable', { error: (error as Error).message });
    return 'busy';
  }
  if (full === 2) { void tellOwnerLocked(share); return 'locked'; }
  if (full !== 0) return 'busy';
  const right = typeof typed === 'string' && typed.length > 0 && typed.length <= 200 && await verifyPassword(typed, share.passHash);
  if (!right) return 'wrong';
  await releaseWindows(keys).catch((error: Error) => logger.debug('Review password: release failed', { error: error.message }));
  const pass = makePass(id, share.passVer ?? 0, now, env.JWT_SECRET);
  const prod = env.NODE_ENV === 'production';
  res.cookie(passCookieName(id), pass.value, { httpOnly: true, secure: true, sameSite: prod ? 'lax' : 'none', path: '/', maxAge: pass.maxAgeMs });
  return 'ok';
}
