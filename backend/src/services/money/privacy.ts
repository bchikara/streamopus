import mongoose from 'mongoose';
import CreatorMoney from '../../models/CreatorMoney';
import MemberTier from '../../models/MemberTier';
import Membership from '../../models/Membership';
import Tip from '../../models/Tip';
import { logger } from '../../utils/logger';
import { connectClient } from '../payments/payoutAccounts';
import { sendMemberMail } from './memberState';
import { endSubscriptionNow } from './moneyStripe';

/**
 * A creator deletes their account: their members must never be charged for
 * a creator who is gone. Every running membership is ended at Stripe first
 * (Stripe refusing stops the deletion, like Cue's own subscription in
 * cancelForDeletion), each member is told, then every tips and membership
 * row goes. Stripe keeps its own records on the creator's account.
 */
export async function forgetMoneyOf(userId: string): Promise<void> {
  const uid = new mongoose.Types.ObjectId(userId);
  const live = await Membership.find({ userId: uid, status: { $in: ['active', 'past_due', 'pending'] }, subscriptionId: { $exists: true } });
  if (live.length) {
    const client = await connectClient();
    for (const m of live) {
      await endSubscriptionNow(client, m.accountId, m.subscriptionId as string);
      await Membership.updateOne({ _id: m._id }, { $set: { status: 'canceled', endedAt: new Date() } });
      await sendMemberMail(m, 'ended').catch((e: Error) => logger.warn('Member ended email failed', { error: e.message }));
    }
  }
  await Promise.all([CreatorMoney.deleteMany({ userId: uid }), MemberTier.deleteMany({ userId: uid }), Membership.deleteMany({ userId: uid }), Tip.deleteMany({ userId: uid })]);
}
