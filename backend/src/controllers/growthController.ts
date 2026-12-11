import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import Referral from '../models/Referral';
import User from '../models/User';
import { REFERRAL_REWARD, HOLD_DAYS } from '../config/referrals';
import { logger } from '../utils/logger';
import { countsOf, landingUrl, mayHideBadge, type ReferralStatus } from '../utils/growthRules';
import { planFor } from '../services/usage';
import { frontendBase, profileOf, setBadgeOff } from '../services/growth/profile';
import { noteVisit } from '../services/growth/attribution';
import { guestPrefill } from '../services/growth/guestContact';

/**
 * Growth loops REST (/api/referrals; gap-growth-loops): the referrals page,
 * the badge switch, the public visit that sets the first-touch cookie, and
 * the guest end screen's sign-up pre-fill.
 */

const fail = (res: Response, what: string) => (error: unknown) => {
  logger.error(what, error as Error);
  res.status(500).json({ success: false, message: 'Something went wrong. Try again.' });
};

function rewardText(): string {
  const r = REFERRAL_REWARD;
  if (r.kind === 'credit') return `$${(r.cents / 100).toFixed(2)} of credit for each person who starts a paid plan and keeps it ${HOLD_DAYS} days.`;
  if (r.kind === 'minutes') return `${r.minutes} extra AI minutes for each person who starts a paid plan and keeps it ${HOLD_DAYS} days.`;
  return 'Rewards for referrals are not set yet. Invites and sign-ups still count here.';
}

/** GET /api/referrals — the referrals page. */
export const getReferrals = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = String(req.user?.userId);
    const [profile, plan, rows] = await Promise.all([
      profileOf(userId), planFor(userId),
      Referral.find({ referrerId: new mongoose.Types.ObjectId(userId) }).select('userId status reason via createdAt convertedAt reward').sort({ createdAt: -1 }).limit(500)
        .lean<Array<{ userId: mongoose.Types.ObjectId; status: ReferralStatus; reason?: string; via: string; createdAt: Date; convertedAt?: Date | null; reward?: { kind: string; amount: number } | null }>>(),
    ]);
    const verified = new Set((await User.find({ _id: { $in: rows.map((r) => r.userId) }, emailVerified: true }).select('_id').lean<Array<{ _id: unknown }>>()).map((u) => String(u._id)));
    const counted = rows.map((r) => ({ status: r.status, verified: verified.has(String(r.userId)) }));
    res.json({
      success: true,
      link: landingUrl(frontendBase(), profile.code as string, 'link'),
      counts: countsOf(profile.visits, counted),
      reward: { kind: REFERRAL_REWARD.kind, text: rewardText(), granted: rows.filter((r) => r.reward).length },
      badge: { off: profile.badgeOff, canHide: mayHideBadge(plan.id), plan: plan.name },
      recent: rows.slice(0, 20).map((r) => ({
        at: r.createdAt, via: r.via, status: r.status === 'signed-up' && !verified.has(String(r.userId)) ? 'pending' : r.status,
        ...(r.status === 'refused' ? { reason: r.reason ?? 'refused' } : r.reason === 'needs-review' ? { reason: 'needs-review' } : {}),
      })),
    });
  } catch (e) { fail(res, 'Referrals read failed')(e); }
};

/** PUT /api/referrals/badge {off} — paid plans may turn "Made with Cue" off. */
export const putBadge = async (req: Request, res: Response): Promise<void> => {
  try {
    const off = (req.body as { off?: unknown })?.off;
    if (typeof off !== 'boolean') { res.status(400).json({ success: false, message: 'off must be true or false.' }); return; }
    const r = await setBadgeOff(String(req.user?.userId), off);
    if (!r.ok) { res.status(402).json({ success: false, code: 'plan-limit', message: r.message }); return; }
    res.json({ success: true, off });
  } catch (e) { fail(res, 'Badge change failed')(e); }
};

/** POST /api/referrals/visit {ref, via} — public; sets the first-touch cookie. Same answer for every code (no enumeration). */
export const postVisit = async (req: Request, res: Response): Promise<void> => {
  try {
    const body = (req.body ?? {}) as { ref?: unknown; via?: unknown };
    await noteVisit(req, res, body.ref, body.via);
    res.json({ success: true });
  } catch (e) { fail(res, 'Referral visit failed')(e); }
};

/** GET /api/referrals/guest-prefill?sessionId= — the signed-in guest's own name and address for the end screen. */
export const getGuestPrefill = async (req: Request, res: Response): Promise<void> => {
  try {
    const p = await guestPrefill(String(req.user?.userId), req.query.sessionId);
    if (!p) { res.status(404).json({ success: false, message: 'Only for guests.' }); return; }
    res.json({ success: true, ...p });
  } catch (e) { fail(res, 'Guest pre-fill failed')(e); }
};
