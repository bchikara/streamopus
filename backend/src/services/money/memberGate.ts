import type { IWebinar } from '../../models/Webinar';
import CreatorMoney from '../../models/CreatorMoney';
import { liveTiers, type PublicTier } from './creatorMoney';
import { membersOnlyOf } from './memberAccess';
import MemberTier from '../../models/MemberTier';
import { sanitizeMembersOnly } from '../../utils/payments/memberRules';

/**
 * What a members-only registration page shows instead of the form (YouTube's
 * "Join to watch" on members-only videos): the tiers that open the show with
 * their prices, where to join (the creator page), and "email me my member
 * link" for people who already are members. Nothing about who is a member.
 */

export interface MemberGate { tiers: PublicTier[]; joinPublicId: string | null }

export async function memberGate(w: Pick<IWebinar, 'userId' | 'members'>): Promise<MemberGate> {
  const mo = membersOnlyOf(w);
  const money = await CreatorMoney.findOne({ userId: w.userId }).select('publicId members').lean<{ publicId: string; members?: { enabled?: boolean } }>();
  const tiers = (await liveTiers(w.userId)).filter((t) => mo.tierIds.length === 0 || mo.tierIds.includes(t.id));
  return { tiers, joinPublicId: money?.members?.enabled ? money.publicId : null };
}

/** The host's `members` patch on a webinar: tiers must be their own live ones; turning it on needs at least one tier. */
export async function membersPatch(input: unknown, hostId: unknown): Promise<{ only: boolean; tierIds: string[] } | string> {
  const own = (await MemberTier.find({ userId: hostId, archivedAt: null }).select('_id').lean<Array<{ _id: unknown }>>()).map((t) => String(t._id));
  return sanitizeMembersOnly(input, own);
}
