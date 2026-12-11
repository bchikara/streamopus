import type { TipSignal } from './tipRules';

/**
 * Connect events about tips and memberships (metadata kind `cue-tip` /
 * `cue-member`, and the subscription and invoice events of memberships),
 * narrowed to what services/money/moneyWebhook.ts needs. Events are matched
 * to rows by Stripe's own ids first (checkout session, subscription,
 * payment intent) and only then by our metadata. Pure.
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const obj = (v: unknown): Obj => (isObj(v) ? v : {});
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const idOf = (v: unknown): string | undefined => str(v) ?? str(obj(v).id);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

export const MONEY_EVENTS = [
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.paid',
  'invoice.payment_failed',
] as const;

export type MoneyEvent =
  | { target: 'tip'; signal: TipSignal; checkoutSessionId?: string; tipId?: string; paymentIntentId?: string }
  /** A product or pay-per-view purchase (metadata kind cue-product); same signals as a tip. */
  | { target: 'purchase'; signal: TipSignal; checkoutSessionId?: string; purchaseId?: string; paymentIntentId?: string }
  | { target: 'member-checkout'; done: boolean; checkoutSessionId?: string; membershipId?: string; subscriptionId?: string; customerId?: string }
  | { target: 'subscription'; object: Obj }
  | { target: 'invoice'; subscriptionId?: string; paid?: InvoicePaid };

/** What a paid membership invoice brought in (revenue reports). */
export interface InvoicePaid { invoiceId: string; amount: number; currency: string; paidAt: number; paymentIntentId?: string }

function tipCheckoutSignal(type: string, o: Obj): TipSignal | null {
  const ps = str(o.payment_status);
  if (type === 'checkout.session.completed') return { kind: 'checkout-completed', paid: ps === 'paid' || ps === 'no_payment_required' };
  if (type === 'checkout.session.async_payment_succeeded') return { kind: 'async-succeeded' };
  if (type === 'checkout.session.async_payment_failed') return { kind: 'async-failed' };
  if (type === 'checkout.session.expired') return { kind: 'checkout-expired' };
  return null;
}

/** Invoice objects name their subscription at the top (older versions) or under parent.subscription_details (newer). */
function invoiceSubscription(o: Obj): string | undefined {
  return idOf(o.subscription) ?? idOf(obj(obj(o.parent).subscription_details).subscription);
}

/** The money a paid invoice took: `amount_paid` in its currency; none for a zero invoice (a trial, a full credit). */
function invoicePaid(o: Obj): InvoicePaid | undefined {
  const invoiceId = str(o.id);
  const amount = num(o.amount_paid);
  const currency = str(o.currency);
  if (!invoiceId || !amount || amount <= 0 || !currency) return undefined;
  const paidAt = num(obj(o.status_transitions).paid_at) ?? num(o.created) ?? Math.floor(Date.now() / 1000);
  return { invoiceId, amount, currency: currency.toLowerCase(), paidAt, paymentIntentId: idOf(o.payment_intent) };
}

/** A money event, or null when the event is not about tips or memberships. */
export function parseMoneyEvent(type: string, o: Obj): MoneyEvent | null {
  if (type.startsWith('customer.subscription.')) {
    return (MONEY_EVENTS as readonly string[]).includes(type) ? { target: 'subscription', object: o } : null;
  }
  if (type === 'invoice.paid') return { target: 'invoice', subscriptionId: invoiceSubscription(o), paid: invoicePaid(o) };
  if (type === 'invoice.payment_failed') return { target: 'invoice', subscriptionId: invoiceSubscription(o) };
  if (!type.startsWith('checkout.session.')) return null;
  const meta = obj(o.metadata);
  const kind = str(meta.kind);
  if (kind === 'cue-tip') {
    const signal = tipCheckoutSignal(type, o);
    return signal ? { target: 'tip', signal, checkoutSessionId: str(o.id), tipId: str(meta.tipId), paymentIntentId: idOf(o.payment_intent) } : null;
  }
  if (kind === 'cue-product') {
    const signal = tipCheckoutSignal(type, o);
    return signal ? { target: 'purchase', signal, checkoutSessionId: str(o.id), purchaseId: str(meta.purchaseId), paymentIntentId: idOf(o.payment_intent) } : null;
  }
  if (kind === 'cue-member') {
    if (type !== 'checkout.session.completed' && type !== 'checkout.session.expired') return null;
    return {
      target: 'member-checkout', done: type === 'checkout.session.completed', checkoutSessionId: str(o.id),
      membershipId: str(meta.membershipId), subscriptionId: idOf(o.subscription), customerId: idOf(o.customer),
    };
  }
  return null;
}
