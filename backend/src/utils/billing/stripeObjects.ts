/**
 * The few fields Cue reads from Stripe's webhook objects, narrowed from
 * unknown JSON. Works with both API shapes: before 2025-03-31 the period end
 * sits on the subscription and an invoice names its `subscription`; from then
 * on they sit on the subscription item and `invoice.parent.subscription_details`.
 */

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const obj = (v: unknown): Obj => (isObj(v) ? v : {});
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
/** An id field that may also arrive expanded as an object with `id`. */
const idOf = (v: unknown): string | undefined => str(v) ?? str(obj(v).id);
const dateOf = (seconds: unknown): Date | undefined => { const n = num(seconds); return n ? new Date(n * 1000) : undefined; };

export interface StripeEvent { id: string; type: string; created: number; object: Obj }

export function parseEvent(body: unknown): StripeEvent | null {
  const e = obj(body);
  const id = str(e.id);
  const type = str(e.type);
  const created = num(e.created);
  const object = obj(obj(e.data).object);
  if (!id || !type || created === undefined || e.object !== 'event') return null;
  return { id, type, created, object };
}

export interface SubscriptionSnap {
  id: string;
  customerId?: string;
  status: string;
  priceId?: string;
  itemId?: string;
  currentPeriodEnd?: Date;
  cancelAtPeriodEnd: boolean;
  trialEnd?: Date;
  userId?: string;
  /** The price's amount per period in the smallest currency unit, times the quantity (before tax and discounts). */
  amount?: number;
  currency?: string;
}

export function parseSubscription(o: Obj): SubscriptionSnap | null {
  const id = str(o.id);
  const status = str(o.status);
  if (!id || !status) return null;
  const items = obj(o.items).data;
  const item = Array.isArray(items) ? obj(items[0]) : {};
  const unit = num(obj(item.price).unit_amount);
  return {
    id, status,
    customerId: idOf(o.customer),
    priceId: idOf(item.price),
    itemId: str(item.id),
    currentPeriodEnd: dateOf(o.current_period_end) ?? dateOf(item.current_period_end),
    cancelAtPeriodEnd: o.cancel_at_period_end === true,
    trialEnd: dateOf(o.trial_end),
    userId: str(obj(o.metadata).userId),
    amount: unit === undefined ? undefined : unit * (num(item.quantity) ?? 1),
    currency: str(obj(item.price).currency),
  };
}

export interface CheckoutSnap { customerId?: string; subscriptionId?: string; userId?: string; mode?: string }

export function parseCheckoutSession(o: Obj): CheckoutSnap {
  return {
    customerId: idOf(o.customer),
    subscriptionId: idOf(o.subscription),
    userId: str(o.client_reference_id) ?? str(obj(o.metadata).userId),
    mode: str(o.mode),
  };
}

export interface InvoiceSnap { customerId?: string; subscriptionId?: string; hostedUrl?: string; attempt: number; nextAttempt?: Date }

export function parseInvoice(o: Obj): InvoiceSnap {
  const viaParent = obj(obj(o.parent).subscription_details).subscription;
  return {
    customerId: idOf(o.customer),
    subscriptionId: idOf(o.subscription) ?? idOf(viaParent),
    hostedUrl: str(o.hosted_invoice_url),
    attempt: num(o.attempt_count) ?? 1,
    nextAttempt: dateOf(o.next_payment_attempt),
  };
}
