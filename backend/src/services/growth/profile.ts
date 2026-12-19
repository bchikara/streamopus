import { createHmac } from 'crypto';
import mongoose from 'mongoose';
import GrowthProfile, { type IGrowthProfile } from '../../models/GrowthProfile';
import { env } from '../../config/env';
import { planFor } from '../usage';
import { badgeShown, isCode, landingUrl, mayHideBadge, newCode, type RefVia } from '../../utils/growthRules';

/**
 * The account's growth profile (models/GrowthProfile.ts): made on first use,
 * with a referral code that never changes. Also the "Made with Cue" badge
 * decision every public surface asks (exports, watch, replay and
 * registration pages, podcast episodes, the embed).
 */

/** The key the referral cookie and card keys are signed with, derived so it is never the sign-in secret itself. */
export const growthSecret = (): string => createHmac('sha256', env.JWT_SECRET).update('cue-growth-v1').digest('base64url');

export const frontendBase = (): string => env.FRONTEND_URL.split(',')[0].trim().replace(/\/$/, '');

const asId = (id: string) => new mongoose.Types.ObjectId(id);

/** The profile with a code, made when missing. A rare code collision is tried again with a new code. */
export async function profileOf(userId: string): Promise<IGrowthProfile> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const found = await GrowthProfile.findOne({ userId: asId(userId) });
    if (found?.code) return found;
    try {
      const made = await GrowthProfile.findOneAndUpdate(
        { userId: asId(userId), code: { $exists: false } },
        { $set: { code: newCode() }, $setOnInsert: { userId: asId(userId) } },
        { upsert: true, new: true },
      );
      if (made?.code) return made;
    } catch (e) {
      if ((e as { code?: number }).code !== 11000) throw e;
    }
  }
  throw new Error('Could not make a referral code');
}

/** The account a code belongs to, or null. */
export async function ownerOfCode(code: unknown): Promise<string | null> {
  if (!isCode(code)) return null;
  const p = await GrowthProfile.findOne({ code }).select('userId').lean<{ userId: mongoose.Types.ObjectId }>();
  return p ? String(p.userId) : null;
}

export interface Badge { show: boolean; href: string }

/** Whether this account's public surfaces carry "Made with Cue", and where it links (with their code). */
export async function badgeFor(userId: unknown, via: RefVia = 'badge'): Promise<Badge> {
  const id = userId == null ? '' : String(userId);
  if (!mongoose.Types.ObjectId.isValid(id)) return { show: true, href: `${frontendBase()}/made-with-cue` };
  const [plan, profile] = await Promise.all([planFor(id), profileOf(id)]);
  return { show: badgeShown(plan.id, profile.badgeOff), href: landingUrl(frontendBase(), profile.code as string, via) };
}

/** Turns the badge off or on. Off only on a paid plan; on is always allowed. */
export async function setBadgeOff(userId: string, off: boolean): Promise<{ ok: true } | { ok: false; message: string }> {
  if (off && !mayHideBadge((await planFor(userId)).id)) return { ok: false, message: 'Removing the Made with Cue badge is part of the paid plans.' };
  await profileOf(userId);
  await GrowthProfile.updateOne({ userId: asId(userId) }, { $set: { badgeOff: off } });
  return { ok: true };
}
