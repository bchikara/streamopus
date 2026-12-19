import type { BillingSource } from '../../config/billing';
import type { PlanId } from '../../config/plans';
import {
  applyCheckout, applyInvoicePaid, applyPaymentFailed, applySubscription, effectivePlanId,
  type BillingState, type Notice, type Step,
} from '../../utils/billing/billingRules';
import { parseCheckoutSession, parseInvoice, parseSubscription, type StripeEvent } from '../../utils/billing/stripeObjects';

/**
 * Applying one verified Stripe event. Storage, lookups and email come in as
 * `deps` (services/billing/webhookStore.ts in the server, in-memory fakes in
 * `__checks__/billing-webhook.check.ts`), so idempotency and every state
 * change are checked without a database.
 *
 * Idempotent by event id: `claim` succeeds once per event; a repeat answers
 * "duplicate" and changes nothing. A failure releases the claim so Stripe's
 * retry applies it.
 */

export const HANDLED_EVENTS = [
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.paid',
  'invoice.payment_failed',
] as const;

export interface BillingAccount { userId: string; email?: string; name?: string; plan?: PlanId; billing: BillingState }

export interface AccountQuery { userId?: string; customerId?: string; subscriptionId?: string }

export interface EventRecord { state: 'done' | 'ignored'; userId?: string; customerId?: string; subscriptionId?: string; summary: string }

export interface WebhookDeps {
  cfg: BillingSource;
  now: () => Date;
  claim: (e: StripeEvent) => Promise<boolean>;
  finish: (e: StripeEvent, record: EventRecord) => Promise<void>;
  release: (eventId: string) => Promise<void>;
  findAccount: (q: AccountQuery) => Promise<BillingAccount | null>;
  /** `prev` is the state the step started from: only the fields that changed are written, so two events applied at once do not undo each other. */
  saveAccount: (userId: string, billing: BillingState, plan: PlanId, prev?: BillingState) => Promise<void>;
  notify: (account: BillingAccount, notices: Notice[]) => Promise<void>;
}

export type WebhookOutcome = 'applied' | 'duplicate' | 'ignored';

interface Plan { query: AccountQuery; step: (prev: BillingState, deps: WebhookDeps) => Step }

function planFor(e: StripeEvent): Plan | null {
  switch (e.type) {
    case 'checkout.session.completed': {
      const s = parseCheckoutSession(e.object);
      return { query: { userId: s.userId, customerId: s.customerId }, step: (prev) => applyCheckout(prev, s) };
    }
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted': {
      const sub = parseSubscription(e.object);
      if (!sub) return null;
      return { query: { userId: sub.userId, subscriptionId: sub.id, customerId: sub.customerId }, step: (prev, d) => applySubscription(prev, sub, e.created, d.cfg, d.now()) };
    }
    case 'invoice.paid': {
      const inv = parseInvoice(e.object);
      return { query: { subscriptionId: inv.subscriptionId, customerId: inv.customerId }, step: (prev) => applyInvoicePaid(prev, inv) };
    }
    case 'invoice.payment_failed': {
      const inv = parseInvoice(e.object);
      return { query: { subscriptionId: inv.subscriptionId, customerId: inv.customerId }, step: (prev, d) => applyPaymentFailed(prev, inv, d.cfg.graceDays, d.now()) };
    }
    default: return null;
  }
}

const describe = (s: BillingState, plan: PlanId) => `status=${s.status ?? 'none'} plan=${s.plan ?? '-'} effective=${plan}`;

async function apply(e: StripeEvent, p: Plan, deps: WebhookDeps): Promise<EventRecord> {
  const account = await deps.findAccount(p.query);
  if (!account) return { state: 'ignored', ...p.query, userId: undefined, summary: 'no matching account' };
  const { next, notices, changed } = p.step(account.billing, deps);
  const ids = { userId: account.userId, customerId: next.customerId, subscriptionId: next.subscriptionId };
  if (!changed) return { state: 'ignored', ...ids, summary: 'no change (stale, other subscription, or nothing to do)' };
  const plan = effectivePlanId(account.plan, next, deps.cfg.graceDays, deps.now());
  await deps.saveAccount(account.userId, next, plan, account.billing);
  if (notices.length) await deps.notify({ ...account, billing: next, plan }, notices);
  return { state: 'done', ...ids, summary: describe(next, plan) };
}

export async function processEvent(e: StripeEvent, deps: WebhookDeps): Promise<WebhookOutcome> {
  if (!(await deps.claim(e))) return 'duplicate';
  try {
    const p = planFor(e);
    const record = p ? await apply(e, p, deps) : { state: 'ignored' as const, summary: 'event type not handled' };
    await deps.finish(e, record);
    return record.state === 'done' ? 'applied' : 'ignored';
  } catch (error) {
    await deps.release(e.id).catch(() => undefined);
    throw error;
  }
}
