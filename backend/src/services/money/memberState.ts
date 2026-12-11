import Membership, { type IMembership } from '../../models/Membership';
import MemberTier from '../../models/MemberTier';
import { memberStatusOf, type MemberStatus } from '../../utils/payments/memberRules';
import { priceText } from '../../utils/payments/ticketRules';
import { open } from '../../utils/secretBox';
import { sendEmail } from '../emailService';
import { memberMail, type MemberMailKind } from '../email/templates/members';
import { logger } from '../../utils/logger';
import { creatorName } from './creatorMoney';
import { memberPageUrl } from './memberships';
import type { SubSnap } from './moneyStripe';

/**
 * A membership follows its Stripe subscription: status, period end and the
 * cancel flag, from the webhook or from Stripe's answer to the member's own
 * cancel. Older subscription events (by `created`) are ignored. The emails
 * go out on the change itself, read from the row before and after one
 * conditional write, so the webhook arriving after the member's click never
 * sends a second one.
 */

const day = (d?: Date | null): string | undefined => (d ? d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : undefined);

export async function sendMemberMail(m: IMembership, kind: MemberMailKind, opts: { estimate?: boolean } = {}): Promise<void> {
  const row = await Membership.findById(m._id).select('+keySealed');
  if (!row?.keySealed) return;
  const tier = await MemberTier.findById(m.tierId).select('name').lean<{ name: string }>();
  const price = `${priceText(m.amount, m.currency)} a month${opts.estimate ? ' plus any tax' : ''}`;
  const mail = memberMail({
    kind, creator: await creatorName(m.userId), tier: tier?.name ?? 'Member', price, date: day(row.currentPeriodEnd), link: memberPageUrl(open(row.keySealed, 'platform-tokens')),
  });
  await sendEmail({ kind: `member_${kind === 'renewal' ? 'renewal_reminder' : kind}`, to: m.email, ...mail });
}

type Change = { from: { status: MemberStatus; cancel: boolean }; to: { status: MemberStatus; cancel: boolean } };

async function notices(m: IMembership, c: Change): Promise<void> {
  const live = (s: MemberStatus) => s === 'active' || s === 'past_due';
  if (c.to.status === 'active' && !m.welcomedAt) {
    const claimed = await Membership.updateOne({ _id: m._id, welcomedAt: { $exists: false } }, { $set: { welcomedAt: new Date() } });
    if (claimed.modifiedCount === 1) await sendMemberMail(m, 'welcome');
    return;
  }
  if (live(c.to.status) && c.to.cancel && !c.from.cancel) await sendMemberMail(m, 'cancel_scheduled');
  if (c.to.status === 'canceled' && live(c.from.status)) await sendMemberMail(m, 'ended');
}

/** Applies one subscription snapshot. `seenAt` is the event's `created` (absent for Stripe's direct answer to our own call). */
export async function applySub(m: IMembership, snap: SubSnap, seenAt?: number): Promise<'applied' | 'ignored'> {
  if (seenAt !== undefined && m.stripeSeenAt !== undefined && seenAt < m.stripeSeenAt) return 'ignored';
  if (m.subscriptionId && m.subscriptionId !== snap.id) return 'ignored';
  const status = memberStatusOf(snap.status) ?? m.status;
  const now = new Date();
  const set: Record<string, unknown> = { status, cancelAtPeriodEnd: snap.cancelAtPeriodEnd, subscriptionId: snap.id };
  if (snap.customerId) set.customerId = snap.customerId;
  if (snap.periodEnd) set.currentPeriodEnd = new Date(snap.periodEnd * 1000);
  if (seenAt !== undefined) set.stripeSeenAt = seenAt;
  if (status === 'active' && !m.startedAt) set.startedAt = now;
  if (status === 'canceled' && !m.endedAt) set.endedAt = now;
  const filter = { _id: m._id, status: m.status, cancelAtPeriodEnd: m.cancelAtPeriodEnd };
  const after = await Membership.findOneAndUpdate(filter, { $set: set }, { new: true });
  if (!after) {
    const fresh = await Membership.findById(m._id);
    if (!fresh || (fresh.status === m.status && fresh.cancelAtPeriodEnd === m.cancelAtPeriodEnd)) return 'ignored';
    return applySub(fresh, snap, seenAt);
  }
  await notices(after, { from: { status: m.status, cancel: m.cancelAtPeriodEnd }, to: { status: after.status, cancel: after.cancelAtPeriodEnd } })
    .catch((e: Error) => logger.warn('Member email failed', { membershipId: String(m._id), error: e.message }));
  return 'applied';
}
