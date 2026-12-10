import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import GrowthProfile from '../../models/GrowthProfile';
import Referral from '../../models/Referral';
import User from '../../models/User';
import { env } from '../../config/env';
import { ATTRIBUTION_DAYS } from '../../config/referrals';
import { logger } from '../../utils/logger';
import { attributionVerdict, isVia, readRef, signRef, visitDecision, type RefCookie, type RefVia } from '../../utils/growthRules';
import { growthSecret, ownerOfCode } from './profile';

/**
 * First-touch referral attribution. A visit through a referral link, the
 * "Made with Cue" badge or a guest end screen (POST /api/referrals/visit)
 * sets one signed, httpOnly cookie on the API for ATTRIBUTION_DAYS; while it
 * lasts no other link replaces it, and only the first visit counts as
 * "invited". A sign-up (email, Google or GitHub) made while it lasts is
 * credited to that code's owner, unless the rules say it is the same person
 * or team (utils/growthRules.ts attributionVerdict): then it is kept as
 * refused with the reason and never counts.
 */

export const REF_COOKIE = 'cue_ref';
const MAX_AGE_MS = ATTRIBUTION_DAYS * 86_400_000;

const cookieOptions = () => ({
  httpOnly: true, secure: true, path: '/api',
  sameSite: (env.NODE_ENV === 'production' ? 'lax' : 'none') as 'lax' | 'none',
});

export const readRefCookie = (req: Request, now = Date.now()): RefCookie | null =>
  readRef(growthSecret(), (req.cookies as Record<string, unknown> | undefined)?.[REF_COOKIE], now, MAX_AGE_MS);

export type VisitOutcome = 'set' | 'keep' | 'unknown-code' | 'self';

/** A visit with ?ref=: sets the cookie when the rules allow and counts it once. */
export async function noteVisit(req: Request, res: Response, code: unknown, via: unknown): Promise<VisitOutcome> {
  const owner = await ownerOfCode(code);
  const existing = readRefCookie(req);
  const verdict = visitDecision({ existing, codeOwnerId: owner, visitorId: req.user?.userId ?? null });
  if (verdict !== 'set' || !owner) return verdict;
  const how: RefVia = isVia(via) ? via : 'link';
  res.cookie(REF_COOKIE, signRef(growthSecret(), code as string, how, Date.now()), { ...cookieOptions(), maxAge: MAX_AGE_MS });
  await GrowthProfile.updateOne({ userId: new mongoose.Types.ObjectId(owner) }, { $inc: { visits: 1 } });
  return 'set';
}

/**
 * Credits a brand-new account to the cookie's referrer (once: Referral.userId
 * is unique). Returns how they came, for the sign-up analytics event. Never
 * throws: a failure here must not fail a sign-up.
 */
export async function attributeSignup(req: Request, res: Response, user: { _id: unknown; email: string }): Promise<RefVia | null> {
  try {
    const ref = readRefCookie(req);
    if (!ref) return null;
    res.clearCookie(REF_COOKIE, cookieOptions());
    const referrerId = await ownerOfCode(ref.code);
    if (!referrerId) return null;
    const referrer = await User.findById(referrerId).select('email').lean<{ email: string }>();
    if (!referrer) return null;
    const userId = String(user._id);
    const verdict = attributionVerdict({ referrerId, referrerEmail: referrer.email, userId, userEmail: user.email });
    await Referral.create({
      referrerId: new mongoose.Types.ObjectId(referrerId), userId: new mongoose.Types.ObjectId(userId), via: ref.via,
      status: verdict.ok ? 'signed-up' : 'refused', ...(verdict.ok ? {} : { reason: verdict.reason }),
    });
    if (!verdict.ok) logger.info('Referral refused', { reason: verdict.reason });
    return verdict.ok ? ref.via : null;
  } catch (e) {
    if ((e as { code?: number }).code !== 11000) logger.warn('Referral attribution skipped', { error: (e as Error).message });
    return null;
  }
}

/** For the signed_up analytics event: how the person arrived. */
export function signupVia(via: RefVia | null, from: unknown): 'direct' | 'referral' | 'badge' | 'guest_end' {
  if (via === 'badge') return 'badge';
  if (via === 'guest-end') return 'guest_end';
  if (via === 'link') return 'referral';
  return from === 'guest-end' ? 'guest_end' : 'direct';
}
