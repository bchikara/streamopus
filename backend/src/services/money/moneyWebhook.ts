import mongoose from 'mongoose';
import Membership, { type IMembership } from '../../models/Membership';
import type { ConnectEvent } from '../../utils/payments/connectEvents';
import type { MoneyEvent } from '../../utils/payments/moneyEvents';
import type { TipSignal } from '../../utils/payments/tipRules';
import { connectClient } from '../payments/payoutAccounts';
import { applySub } from './memberState';
import { endSubscriptionNow, refundStrayPayment, retrieveSubscription, subSnapOf } from './moneyStripe';
import { applyTipSignal, findTip } from './tips';
import { applyPurchaseSignal, findPurchase } from './purchases';
import { memberPaymentRefunded, recordMemberPayment } from './memberPayments';

/**
 * Connect events for tips and memberships (called from
 * services/payments/connectWebhook.ts inside its claim, so each event id is
 * applied once). Every change needs the event's `account` to be the
 * creator's account the row was sold on; platform events change nothing.
 * Rows are found by Stripe's ids first (checkout session, subscription,
 * payment intent), then by our metadata only for a row still waiting for
 * its checkout id.
 */

type Outcome = 'applied' | 'ignored' | 'wrong-account';
export interface MoneyApplied { outcome: Outcome; summary: string; userId?: string }

async function findMembership(keys: { checkoutSessionId?: string; subscriptionId?: string; membershipId?: string }): Promise<IMembership | null> {
  if (keys.subscriptionId) {
    const bySub = await Membership.findOne({ subscriptionId: keys.subscriptionId });
    if (bySub) return bySub;
  }
  if (keys.checkoutSessionId) {
    const byCs = await Membership.findOne({ checkoutSessionId: keys.checkoutSessionId });
    if (byCs) return byCs;
  }
  const id = keys.membershipId;
  if (id && mongoose.Types.ObjectId.isValid(id)) {
    // Only a row not yet tied to a subscription; the caller still checks the event's account against the row's.
    return Membership.findOne({ _id: id, subscriptionId: { $exists: false } });
  }
  return null;
}

/** Reads the subscription from Stripe and applies it (checkout completion and invoice events carry only its id). */
async function refreshFromStripe(m: IMembership, subscriptionId: string, seenAt: number): Promise<Outcome> {
  const snap = await retrieveSubscription(await connectClient(), m.accountId, subscriptionId);
  return snap ? applySub(m, snap, seenAt) : 'ignored';
}

/**
 * Backstop (security review 2026-12-11): money Cue made a checkout for but
 * holds no row for (the creator deleted their account while a checkout was
 * open) is undone at once: the subscription ends, the tip is refunded.
 * Only for our own checkouts (metadata kind cue-member / cue-tip) on the
 * connected account the event came from.
 */
async function orphanSubscription(account: string, subscriptionId: string): Promise<MoneyApplied> {
  await endSubscriptionNow(await connectClient(), account, subscriptionId);
  return { outcome: 'applied', summary: 'subscription with no membership ended' };
}

async function memberCheckout(e: Extract<MoneyEvent, { target: 'member-checkout' }>, account: string, created: number): Promise<MoneyApplied> {
  const m = await findMembership(e);
  if (!m) return e.done && e.subscriptionId ? orphanSubscription(account, e.subscriptionId) : { outcome: 'ignored', summary: 'no matching membership' };
  const userId = String(m.userId);
  if (m.accountId !== account) return { outcome: 'wrong-account', summary: 'membership checkout from another account', userId };
  if (!e.done) {
    const r = await Membership.updateOne({ _id: m._id, status: 'pending', subscriptionId: { $exists: false } }, { $set: { status: 'expired', endedAt: new Date() } });
    return { outcome: r.modifiedCount ? 'applied' : 'ignored', summary: 'membership checkout expired', userId };
  }
  if (!e.subscriptionId) return { outcome: 'ignored', summary: 'completed without a subscription', userId };
  const outcome = await refreshFromStripe(m, e.subscriptionId, created);
  return { outcome, summary: `membership checkout completed, ${outcome}`, userId };
}

async function subscription(o: Record<string, unknown>, account: string, created: number): Promise<MoneyApplied> {
  const snap = subSnapOf(o);
  if (!snap) return { outcome: 'ignored', summary: 'not a subscription' };
  const m = await findMembership({ subscriptionId: snap.id, membershipId: snap.membershipId });
  const ours = (o.metadata as Record<string, unknown> | undefined)?.kind === 'cue-member';
  if (!m) return ours && snap.status !== 'canceled' ? orphanSubscription(account, snap.id) : { outcome: 'ignored', summary: 'no matching membership' };
  if (m.accountId !== account) return { outcome: 'wrong-account', summary: 'subscription from another account', userId: String(m.userId) };
  const outcome = await applySub(m, snap, created);
  return { outcome, summary: `membership ${m.status} -> ${snap.status ?? '?'}`, userId: String(m.userId) };
}

/** A product purchase; a paid checkout with no row (the creator left while it was open) is refunded at once. */
async function purchase(money: Extract<MoneyEvent, { target: 'purchase' }>, account: string): Promise<MoneyApplied> {
  const pu = await findPurchase(money);
  if (!pu) {
    const paid = (money.signal.kind === 'checkout-completed' && money.signal.paid) || money.signal.kind === 'async-succeeded';
    if (!paid || !money.paymentIntentId) return { outcome: 'ignored', summary: 'no matching purchase' };
    await refundStrayPayment(await connectClient(), account, money.paymentIntentId);
    return { outcome: 'applied', summary: 'purchase with no row refunded' };
  }
  const outcome = await applyPurchaseSignal(pu, money.signal, { account, paymentIntentId: money.paymentIntentId });
  return { outcome, summary: `purchase ${pu.status} ${outcome === 'applied' ? '->' : 'kept,'} ${money.signal.kind}`, userId: String(pu.userId) };
}

async function invoice(money: Extract<MoneyEvent, { target: 'invoice' }>, account: string, created: number): Promise<MoneyApplied> {
  if (!money.subscriptionId) return { outcome: 'ignored', summary: 'invoice without a subscription' };
  const m = await findMembership({ subscriptionId: money.subscriptionId });
  if (!m) return { outcome: 'ignored', summary: 'invoice for no membership' };
  if (m.accountId !== account) return { outcome: 'wrong-account', summary: 'invoice from another account', userId: String(m.userId) };
  if (money.paid) await recordMemberPayment(m, money.paid);
  return { outcome: await refreshFromStripe(m, money.subscriptionId, created), summary: 'membership re-read after an invoice', userId: String(m.userId) };
}

export async function applyMoneyEvent(e: Extract<ConnectEvent, { kind: 'money' }>): Promise<MoneyApplied> {
  if (!e.account) return { outcome: 'ignored', summary: 'not from a connected account' };
  const money = e.money;
  if (money.target === 'purchase') return purchase(money, e.account);
  if (money.target === 'tip') {
    const t = await findTip(money);
    if (!t) {
      const paid = (money.signal.kind === 'checkout-completed' && money.signal.paid) || money.signal.kind === 'async-succeeded';
      if (!paid || !money.paymentIntentId) return { outcome: 'ignored', summary: 'no matching tip' };
      await refundStrayPayment(await connectClient(), e.account, money.paymentIntentId);
      return { outcome: 'applied', summary: 'tip with no row refunded' };
    }
    const outcome = await applyTipSignal(t, money.signal, { account: e.account, paymentIntentId: money.paymentIntentId });
    return { outcome, summary: `tip ${t.status} ${outcome === 'applied' ? '->' : 'kept,'} ${money.signal.kind}`, userId: String(t.userId) };
  }
  if (money.target === 'member-checkout') return memberCheckout(money, e.account, e.created);
  if (money.target === 'subscription') return subscription(money.object, e.account, e.created);
  return invoice(money, e.account, e.created);
}

/**
 * A refund or dispute on a charge that is no ticket: a tip's or a purchase's,
 * found by its payment intent; a full refund of a membership payment marks
 * that payment refunded in the revenue report (access follows the subscription).
 */
export async function applyTipCharge(e: Extract<ConnectEvent, { kind: 'ticket' }>): Promise<MoneyApplied | null> {
  const signal = e.signal;
  if (!['refunded', 'dispute-opened', 'dispute-closed'].includes(signal.kind) || !e.keys.paymentIntentId) return null;
  const pu = await findPurchase({ paymentIntentId: e.keys.paymentIntentId });
  if (pu) {
    const outcome = await applyPurchaseSignal(pu, signal as TipSignal, { account: e.account, paymentIntentId: e.keys.paymentIntentId });
    return { outcome, summary: `purchase ${pu.status} ${outcome === 'applied' ? '->' : 'kept,'} ${signal.kind}`, userId: String(pu.userId) };
  }
  if (signal.kind === 'refunded' && signal.full) {
    const mp = await memberPaymentRefunded(e.keys.paymentIntentId, e.account);
    if (mp) return mp;
  }
  const t = await findTip({ paymentIntentId: e.keys.paymentIntentId });
  if (!t) return null;
  const outcome = await applyTipSignal(t, signal as TipSignal, { account: e.account, paymentIntentId: e.keys.paymentIntentId });
  return { outcome, summary: `tip ${t.status} ${outcome === 'applied' ? '->' : 'kept,'} ${signal.kind}`, userId: String(t.userId) };
}
