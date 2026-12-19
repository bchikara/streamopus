import mongoose from 'mongoose';
import GrowthProfile from '../../models/GrowthProfile';
import Referral from '../../models/Referral';
import User from '../../models/User';
import { billingConfig } from '../../config/billing';
import { HOLD_DAYS, MAX_REWARDS_PER_REFERRER, REFERRAL_REWARD } from '../../config/referrals';
import { logger } from '../../utils/logger';
import { cardKeyOf, conversionVerdict, rewardDue } from '../../utils/growthRules';
import type { StripeEvent } from '../../utils/billing/stripeObjects';
import { StripeError, stripeRequest } from '../billing/stripeApi';
import { stripeClient } from '../billing/billingAccount';
import { growthSecret } from './profile';

/**
 * Referral conversions and rewards from Cue's own billing events (the
 * platform Stripe webhook, controllers/billingController.ts, after the event
 * was applied):
 *  - invoice.paid with money taken: the card's fingerprint is read from the
 *    charge and kept (hashed) on the payer's profile; a referred account's
 *    first such invoice converts its referral, unless the card is one the
 *    referrer or another of their converted referrals paid with (same payer).
 *  - charge.refunded: a converted referral whose reward was not granted yet is
 *    refused (refund); a granted one is marked so the owner can see it.
 * Rewards (config/referrals.ts, none by default) are granted by the retention
 * sweep once a conversion has stood HOLD_DAYS. Never throws into the webhook.
 */

type Obj = Record<string, unknown>;
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const obj = (v: unknown): Obj => (v && typeof v === 'object' ? v as Obj : {});

async function userByCustomer(customerId: string | undefined): Promise<string | null> {
  if (!customerId) return null;
  const u = await User.findOne({ 'billing.customerId': customerId }).select('_id').lean<{ _id: mongoose.Types.ObjectId }>();
  return u ? String(u._id) : null;
}

/** Payment method types whose details carry a fingerprint of the card or bank account (Stripe). */
const FINGERPRINTED = ['card', 'card_present', 'us_bank_account', 'sepa_debit', 'bacs_debit', 'au_becs_debit', 'acss_debit'] as const;

/** The payer's fingerprint from the charge's payment details, of whichever fingerprinted type it was. */
export function fingerprintOf(details: unknown): string | null {
  const d = obj(details);
  for (const t of FINGERPRINTED) {
    const fp = str(obj(d[t]).fingerprint);
    if (fp) return `${t}:${fp}`;
  }
  return null;
}

const transient = (e: unknown): boolean => e instanceof StripeError ? e.status === 429 || e.status >= 500 : true;

/** The charge's payer key, asked twice when Stripe answers with a passing error; null when there is none (Link, wallets without one) or it cannot be read. */
async function cardKeyOfCharge(chargeId: string | undefined): Promise<string | null> {
  if (!chargeId) return null;
  const cfg = await billingConfig();
  if (!cfg.configured) return null;
  for (let attempt = 1; ; attempt++) {
    try {
      const charge = await stripeRequest(stripeClient(cfg), 'GET', `/v1/charges/${encodeURIComponent(chargeId)}`);
      const fp = fingerprintOf(charge.payment_method_details);
      return fp ? cardKeyOf(growthSecret(), fp) : null;
    } catch (e) {
      if (attempt >= 2 || !transient(e)) { logger.warn('Referral payer read failed', { error: (e as Error).message }); return null; }
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}

/** The invoice's charge: `charge` on older API versions, `payments.data[0].payment.charge` on newer ones. */
function chargeOfInvoice(inv: Obj): string | undefined {
  const first = Array.isArray(obj(inv.payments).data) ? obj((obj(inv.payments).data as unknown[])[0]) : {};
  return str(inv.charge) ?? str(obj(first.payment).charge);
}

async function onInvoicePaid(inv: Obj): Promise<void> {
  if (!(typeof inv.amount_paid === 'number' && inv.amount_paid > 0)) return;
  const userId = await userByCustomer(str(inv.customer));
  if (!userId) return;
  const cardKey = await cardKeyOfCharge(chargeOfInvoice(inv));
  if (cardKey) await GrowthProfile.updateOne({ userId: new mongoose.Types.ObjectId(userId) }, { $addToSet: { cards: cardKey }, $setOnInsert: { userId: new mongoose.Types.ObjectId(userId) } }, { upsert: true });
  const ref = await Referral.findOne({ userId: new mongoose.Types.ObjectId(userId), status: 'signed-up' });
  if (!ref) return;
  const [referrer, siblings] = await Promise.all([
    GrowthProfile.findOne({ userId: ref.referrerId }).select('cards').lean<{ cards?: string[] }>(),
    Referral.find({ referrerId: ref.referrerId, status: 'converted', cardKey: { $exists: true } }).select('cardKey').lean<Array<{ cardKey?: string }>>(),
  ]);
  const verdict = conversionVerdict({ cardKey, referrerCards: referrer?.cards ?? [], siblingCards: siblings.map((s) => s.cardKey ?? '').filter(Boolean) });
  if (!verdict.ok && verdict.reason === 'unverified') {
    // Fail closed: no payer fingerprint, no conversion. It stays signed up for review; the next paid invoice tries again.
    await Referral.updateOne({ _id: ref._id, status: 'signed-up' }, { $set: { reason: 'needs-review' } });
    logger.warn('Referral conversion held: payer could not be verified');
    return;
  }
  const set = verdict.ok ? { status: 'converted', convertedAt: new Date(), cardKey } : { status: 'refused', reason: verdict.reason };
  await Referral.updateOne({ _id: ref._id, status: 'signed-up' }, { $set: set, ...(verdict.ok ? { $unset: { reason: 1 } } : {}) });
  logger.info(verdict.ok ? 'Referral converted' : 'Referral refused', verdict.ok ? {} : { reason: verdict.reason });
}

async function onRefund(charge: Obj): Promise<void> {
  const userId = await userByCustomer(str(charge.customer));
  if (!userId) return;
  const id = new mongoose.Types.ObjectId(userId);
  const refused = await Referral.updateOne({ userId: id, status: 'converted', reward: null }, { $set: { status: 'refused', reason: 'refund' } });
  if (refused.modifiedCount === 0) await Referral.updateOne({ userId: id, status: 'converted', reward: { $ne: null } }, { $set: { reason: 'refund-after-reward' } });
}

/** Called for every applied (not duplicate) platform billing event. */
export async function referralSignal(e: StripeEvent): Promise<void> {
  try {
    if (e.type === 'invoice.paid') await onInvoicePaid(e.object);
    else if (e.type === 'charge.refunded') await onRefund(e.object);
  } catch (error) {
    logger.warn('Referral billing signal failed', { type: e.type, error: (error as Error).message });
  }
}

async function grantCredit(referrerId: mongoose.Types.ObjectId, referralId: string, cents: number): Promise<string | null> {
  const cfg = await billingConfig();
  const u = await User.findById(referrerId).select('billing.customerId').lean<{ billing?: { customerId?: string } }>();
  const customer = u?.billing?.customerId;
  if (!cfg.configured || !customer) return null;
  const tx = await stripeRequest(stripeClient(cfg), 'POST', `/v1/customers/${encodeURIComponent(customer)}/balance_transactions`,
    { amount: -Math.abs(Math.round(cents)), currency: 'usd', description: 'Cue referral reward', metadata: { referral: referralId } }, `cue-ref-${referralId}`);
  return str(tx.id) ?? 'stripe';
}

/** Grants rewards that are due (retention sweep). Nothing at all while the reward is 'none'. */
export async function grantDueRewards(now = new Date()): Promise<number> {
  const reward = REFERRAL_REWARD;
  if (reward.kind === 'none') return 0;
  const due = await Referral.find({ status: 'converted', reward: null, convertedAt: { $lte: new Date(now.getTime() - HOLD_DAYS * 86_400_000) } }).limit(200);
  let granted = 0;
  for (const r of due) {
    if (!rewardDue({ status: r.status, convertedAt: r.convertedAt, grantedAt: null, rewardKind: reward.kind, now, holdDays: HOLD_DAYS })) continue;
    if (await Referral.countDocuments({ referrerId: r.referrerId, reward: { $ne: null } }) >= MAX_REWARDS_PER_REFERRER) continue;
    if (reward.kind === 'credit') {
      // Stripe's idempotency key (cue-ref-<id>) makes a retried grant the same credit.
      const ref = await grantCredit(r.referrerId, String(r._id), reward.cents);
      if (!ref) continue;
      await Referral.updateOne({ _id: r._id, reward: null }, { $set: { reward: { kind: 'credit', amount: reward.cents, grantedAt: now, ref } } });
    } else {
      // Claimed first, so a crash between the two writes can never add the minutes twice.
      const claim = await Referral.updateOne({ _id: r._id, reward: null }, { $set: { reward: { kind: 'minutes', amount: reward.minutes, grantedAt: now, ref: 'minutes' } } });
      if (claim.modifiedCount !== 1) continue;
      await GrowthProfile.updateOne({ userId: r.referrerId }, { $inc: { bonusMinutes: reward.minutes } });
    }
    granted++;
  }
  if (granted) logger.info('Referral rewards granted', { granted, kind: reward.kind });
  return granted;
}
