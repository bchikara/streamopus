import type mongoose from 'mongoose';
import GrowthProfile from '../../models/GrowthProfile';
import Referral from '../../models/Referral';
import SessionEmbed from '../../models/SessionEmbed';
import { FunnelProgress } from '../../models/FunnelProgress';

/**
 * Growth loop rows when an account goes (services/accountDeletion.ts): its
 * profile (code, badge choice, card keys, invited address), every referral
 * it made or came through, its embeds and its trial funnel row. And the data download's sections
 * (services/accountExportSections.ts); card keys are left out (they are only
 * useful to Cue's abuse check).
 */
export async function forgetGrowthOf(uid: mongoose.Types.ObjectId): Promise<void> {
  await Promise.all([
    GrowthProfile.deleteMany({ userId: uid }),
    Referral.deleteMany({ $or: [{ userId: uid }, { referrerId: uid }] }),
    SessionEmbed.deleteMany({ userId: uid }),
    FunnelProgress.deleteMany({ userId: uid }),
  ]);
}

/** A session's embed goes with the session (services/sessionPurge and webinar deletion call this). */
export const forgetEmbedOfSessions = (sessionIds: mongoose.Types.ObjectId[]) => SessionEmbed.deleteMany({ sessionId: { $in: sessionIds } });

export const growthExportQueries = (uid: mongoose.Types.ObjectId) => ({
  growthProfile: GrowthProfile.find({ userId: uid }).select('-cards'),
  referrals: Referral.find({ referrerId: uid }).select('-cardKey -userId'),
  referredBy: Referral.find({ userId: uid }).select('via status createdAt'),
  embeds: SessionEmbed.find({ userId: uid }),
  trialFunnel: FunnelProgress.find({ userId: uid }).select('-_id -userId -__v'),
});
