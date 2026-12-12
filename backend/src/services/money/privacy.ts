import mongoose from 'mongoose';
import CreatorMoney from '../../models/CreatorMoney';
import MemberTier from '../../models/MemberTier';
import Membership from '../../models/Membership';
import Tip from '../../models/Tip';
import { logger } from '../../utils/logger';
import { connectClient } from '../payments/payoutAccounts';
import { sendMemberMail } from './memberState';
import { closeCheckout, endSubscriptionNow } from './moneyStripe';

const REAL_CHECKOUT = /^cs_/;

/**
 * Security review 2026-12-11: open checkouts (a join or a tip nobody has paid
 * yet) are closed at Stripe before their rows go, so a payment finished later
 * cannot start a subscription or take money nobody can see or cancel. The
 * webhook backstop (moneyWebhook.ts) undoes anything that still slips by.
 */
async function closeOpenCheckouts(uid: mongoose.Types.ObjectId): Promise<void> {
  const joins = await Membership.find({ userId: uid, status: 'pending', subscriptionId: { $exists: false } }).select('accountId checkoutSessionId').lean<Array<{ accountId: string; checkoutSessionId: string }>>();
  const tips = await Tip.find({ userId: uid, status: 'pending' }).select('accountId checkoutSessionId').lean<Array<{ accountId: string; checkoutSessionId: string }>>();
  const open = [...joins, ...tips].filter((r) => REAL_CHECKOUT.test(r.checkoutSessionId));
  if (!open.length) return;
  const client = await connectClient();
  for (const r of open) await closeCheckout(client, r.accountId, r.checkoutSessionId);
}

/**
 * A creator deletes their account: their members must never be charged for
 * a creator who is gone. Every running membership is ended at Stripe first
 * (Stripe refusing stops the deletion, like Cue's own subscription in
 * cancelForDeletion), each member is told, then every tips and membership
 * row goes. Stripe keeps its own records on the creator's account.
 */
export async function forgetMoneyOf(userId: string): Promise<void> {
  const uid = new mongoose.Types.ObjectId(userId);
  await closeOpenCheckouts(uid);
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
