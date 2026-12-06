import mongoose from 'mongoose';
import { billingConfig, type BillingConfig } from '../../config/billing';
import User from '../../models/User';
import type { BillingState, Money, Notice } from '../../utils/billing/billingRules';
import { logger } from '../../utils/logger';
import { sendEmail } from '../emailService';
import { RENEWAL_LEAD_DAYS } from '../lifecycle/lifecycleRules';
import { sendOnce, tally, type PassResult } from '../lifecycle/send';
import { billingKind, billingMail } from './billingEmails';
import { stripeClient } from './billingAccount';
import { previewNextInvoice } from './stripeApi';
import { reminderFor } from './renewalRules';
import { billingLinks } from './webhookStore';

/**
 * Apple's renewal reminder: before every renewal Cue emails the amount, the
 * date and one-click links to manage or cancel; 7 days ahead for yearly
 * plans, 3 for monthly, and 3 before a free trial turns into a charge. Once
 * per account and period end (services/lifecycle/send.ts claims it). The
 * amount is Stripe's preview of the next invoice (tax and discounts in);
 * when Stripe cannot say, the plan's list price marked "plus any tax".
 * A plan set to end at the period end gets no reminder: nothing will be charged.
 */

interface Row { _id: mongoose.Types.ObjectId; email: string; name?: string; provider?: string; billing?: BillingState }

const DAY = 86_400_000;

async function amountFor(cfg: BillingConfig, b: BillingState): Promise<Money | undefined> {
  if (b.customerId && b.subscriptionId) {
    try {
      const preview = await previewNextInvoice(stripeClient(cfg), b.customerId, b.subscriptionId);
      if (preview) return preview;
    } catch (e) {
      logger.warn('Renewal reminder: Stripe gave no invoice preview, using the list price', { error: (e as Error).message });
    }
  }
  return typeof b.amount === 'number' && b.currency ? { cents: b.amount, currency: b.currency, estimate: true } : undefined;
}

async function remind(cfg: BillingConfig, u: Row, now: Date): Promise<'sent' | 'already' | 'suppressed' | 'failed' | 'none'> {
  const b = u.billing ?? {};
  const due = reminderFor(b, now);
  if (!due) return 'none';
  const kind = billingKind(due.notice);
  return sendOnce(String(u._id), kind, due.end.toISOString(), async () => {
    const amount = await amountFor(cfg, b);
    const notice: Notice = due.notice.kind === 'renewal_reminder' || due.notice.kind === 'trial_ending' ? { ...due.notice, amount } : due.notice;
    await sendEmail({ kind, to: u.email, ...billingMail(notice, u.name, billingLinks()) });
  });
}

/** One pass: every live subscription whose renewal or trial end falls inside its reminder window. */
export async function renewalReminderPass(now = new Date()): Promise<PassResult> {
  const r: PassResult = { sent: 0, failed: 0 };
  const cfg = await billingConfig();
  if (!cfg.configured) return r;
  const horizon = new Date(now.getTime() + RENEWAL_LEAD_DAYS.year * DAY);
  const rows = await User.find({
    provider: { $ne: 'guest' },
    'billing.cancelAtPeriodEnd': { $ne: true },
    $or: [
      { 'billing.status': 'active', 'billing.currentPeriodEnd': { $gt: now, $lte: horizon } },
      { 'billing.status': 'trialing', 'billing.trialEnd': { $gt: now, $lte: horizon } },
    ],
  }).limit(1000).select('email name provider billing').lean<Row[]>();
  for (const u of rows) {
    const o = await remind(cfg, u, now);
    if (o !== 'none') tally(r, o);
  }
  if (r.sent || r.failed) logger.info('Renewal reminders', { ...r });
  return r;
}
