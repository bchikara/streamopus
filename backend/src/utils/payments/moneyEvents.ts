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

export const MONEY_EVENTS = [
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.paid',
  'invoice.payment_failed',
] as const;

export type MoneyEvent =
  | { target: 'tip'; signal: TipSignal; checkoutSessionId?: string; tipId?: string; paymentIntentId?: string }
  | { target: 'member-checkout'; done: boolean; checkoutSessionId?: string; membershipId?: string; subscriptionId?: string; customerId?: string }
  | { target: 'subscription'; object: Obj }
  | { target: 'invoice'; subscriptionId?: string };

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

/** A money event, or null when the event is not about tips or memberships. */
export function parseMoneyEvent(type: string, o: Obj): MoneyEvent | null {
  if (type.startsWith('customer.subscription.')) {
    return (MONEY_EVENTS as readonly string[]).includes(type) ? { target: 'subscription', object: o } : null;
  }
  if (type === 'invoice.paid' || type === 'invoice.payment_failed') return { target: 'invoice', subscriptionId: invoiceSubscription(o) };
  if (!type.startsWith('checkout.session.')) return null;
  const meta = obj(o.metadata);
  const kind = str(meta.kind);
  if (kind === 'cue-tip') {
    const signal = tipCheckoutSignal(type, o);
    return signal ? { target: 'tip', signal, checkoutSessionId: str(o.id), tipId: str(meta.tipId), paymentIntentId: idOf(o.payment_intent) } : null;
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
