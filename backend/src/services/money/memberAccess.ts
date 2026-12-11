import mongoose from 'mongoose';
import Membership from '../../models/Membership';
import MemberTier from '../../models/MemberTier';
import type { IWebinar } from '../../models/Webinar';
import type { IRegistrant } from '../../models/Registrant';
import { memberHasAccess, tierOpens, type MembersOnly } from '../../utils/payments/memberRules';

/**
 * Members-only shows (YouTube members-only videos, Patreon posts): the one
 * check every watch link passes through (services/webinarWatch.ts
 * openByToken: watch page, replay, heartbeats, audience socket, stage).
 * A members-only show opens only for a registrant made from a member page
 * whose membership of THIS host still grants access now, in a tier the show
 * takes; access ends at the period end of a cancelled membership.
 */

export const membersOnlyOf = (w: Pick<IWebinar, 'members'>): MembersOnly => ({
  only: Boolean(w.members?.only),
  tierIds: (w.members?.tierIds ?? []).map(String),
});

export async function memberOpens(w: Pick<IWebinar, 'members' | 'userId'>, r: Pick<IRegistrant, 'memberId'>, now = new Date()): Promise<boolean> {
  const mo = membersOnlyOf(w);
  if (!mo.only) return true;
  if (!r.memberId) return false;
  const m = await Membership.findById(r.memberId).select('userId tierId status currentPeriodEnd cancelAtPeriodEnd')
    .lean<{ userId: mongoose.Types.ObjectId; tierId: mongoose.Types.ObjectId; status: 'active'; currentPeriodEnd?: Date | null; cancelAtPeriodEnd?: boolean }>();
  if (!m || String(m.userId) !== String(w.userId)) return false;
  return memberHasAccess(m, now) && tierOpens(mo, String(m.tierId));
}

/** The member badge for a chat line: the tier's name while the membership grants access, else none. */
export async function memberBadge(memberId: mongoose.Types.ObjectId | undefined, now = new Date()): Promise<string | undefined> {
  if (!memberId) return undefined;
  const m = await Membership.findById(memberId).select('tierId status currentPeriodEnd cancelAtPeriodEnd')
    .lean<{ tierId: mongoose.Types.ObjectId; status: 'active'; currentPeriodEnd?: Date | null; cancelAtPeriodEnd?: boolean }>();
  if (!m || !memberHasAccess(m, now)) return undefined;
  const tier = await MemberTier.findById(m.tierId).select('name').lean<{ name: string }>();
  return tier?.name ? tier.name.slice(0, 60) : 'Member';
}
