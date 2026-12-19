import MemberPayment from '../../models/MemberPayment';
import type { IMembership } from '../../models/Membership';
import type { InvoicePaid } from '../../utils/payments/moneyEvents';
import { platformFee } from '../../utils/payments/tipRules';
import type { MoneyApplied } from './moneyWebhook';

/**
 * Membership payments for revenue reports: one row per paid Stripe invoice
 * (unique invoice id, so a repeated event writes nothing), Cue's fee at the
 * percent the member joined with. Only invoices on the membership's own
 * connected account reach here (moneyWebhook.ts checks the account).
 */

export async function recordMemberPayment(m: IMembership, paid: InvoicePaid): Promise<void> {
  if (paid.currency !== m.currency) return;
  const fee = platformFee(paid.amount, m.feePercent ?? 0);
  await MemberPayment.updateOne(
    { invoiceId: paid.invoiceId },
    { $setOnInsert: { userId: m.userId, membershipId: m._id, accountId: m.accountId, paymentIntentId: paid.paymentIntentId, amount: paid.amount, fee, currency: paid.currency, paidAt: new Date(paid.paidAt * 1000) } },
    { upsert: true },
  );
}

/** A membership payment refunded in full (the creator's Stripe Dashboard): marked once, on the account it was paid on. */
export async function memberPaymentRefunded(paymentIntentId: string, account: string | undefined): Promise<MoneyApplied | null> {
  const mp = await MemberPayment.findOne({ paymentIntentId });
  if (!mp) return null;
  if (mp.accountId !== account) return { outcome: 'wrong-account', summary: 'membership payment from another account', userId: String(mp.userId) };
  const r = await MemberPayment.updateOne({ _id: mp._id, refundedAt: null }, { $set: { refundedAt: new Date() } });
  return { outcome: r.modifiedCount ? 'applied' : 'ignored', summary: 'membership payment refunded', userId: String(mp.userId) };
}
