import type { TicketSignal } from './ticketRules';
import { MONEY_EVENTS, parseMoneyEvent, type MoneyEvent } from './moneyEvents';

/**
 * Stripe Connect webhook events (from creators' connected accounts) narrowed
 * to what ticket sales need. Every event names the connected account it came
 * from in the top-level `account`; a ticket is only ever changed by an event
 * from the account it was sold on. Pure, checked in ticket-rules.check.ts.
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const obj = (v: unknown): Obj => (isObj(v) ? v : {});
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const idOf = (v: unknown): string | undefined => str(v) ?? str(obj(v).id);

export const CONNECT_EVENTS = [
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed',
  'checkout.session.expired',
  'charge.refunded',
  'charge.dispute.created',
  'charge.dispute.closed',
  'account.updated',
  ...MONEY_EVENTS,
] as const;

/** How to find the registration an event is about. */
export interface TicketKeys { checkoutSessionId?: string; registrantId?: string; paymentIntentId?: string }

export type ConnectEvent =
  | { id: string; type: string; created: number; account?: string; kind: 'ticket'; signal: TicketSignal; keys: TicketKeys }
  | { id: string; type: string; created: number; account?: string; kind: 'account' }
  /** Tips and memberships (utils/payments/moneyEvents.ts). */
  | { id: string; type: string; created: number; account?: string; kind: 'money'; money: MoneyEvent }
  | { id: string; type: string; created: number; account?: string; kind: 'other' };

function checkoutSignal(type: string, o: Obj): TicketSignal | null {
  if (type === 'checkout.session.completed') {
    // Delayed methods (bank debits) complete while still unpaid: access waits for async_payment_succeeded.
    const ps = str(o.payment_status);
    return { kind: 'checkout-completed', paid: ps === 'paid' || ps === 'no_payment_required' };
  }
  if (type === 'checkout.session.async_payment_succeeded') return { kind: 'async-succeeded' };
  if (type === 'checkout.session.async_payment_failed') return { kind: 'async-failed' };
  if (type === 'checkout.session.expired') return { kind: 'checkout-expired' };
  return null;
}

function chargeSignal(type: string, o: Obj): TicketSignal | null {
  if (type === 'charge.refunded') {
    const amount = num(o.amount) ?? 0;
    const refunded = num(o.amount_refunded) ?? 0;
    return { kind: 'refunded', full: o.refunded === true || (amount > 0 && refunded >= amount) };
  }
  if (type === 'charge.dispute.created') return { kind: 'dispute-opened' };
  if (type === 'charge.dispute.closed') return { kind: 'dispute-closed', won: str(o.status) === 'won' };
  return null;
}

export function parseConnectEvent(body: unknown): ConnectEvent | null {
  const e = obj(body);
  const id = str(e.id);
  const type = str(e.type);
  const created = num(e.created);
  if (!id || !type || created === undefined || e.object !== 'event') return null;
  const base = { id, type, created, account: str(e.account) };
  const o = obj(obj(e.data).object);
  if (type === 'account.updated') return { ...base, kind: 'account' };
  const money = parseMoneyEvent(type, o);
  if (money) return { ...base, kind: 'money', money };
  const isCue = str(obj(o.metadata).kind);
  const checkout = checkoutSignal(type, o);
  if (checkout) {
    if (isCue !== undefined && isCue !== 'cue-ticket') return { ...base, kind: 'other' };
    const keys = { checkoutSessionId: str(o.id), registrantId: str(obj(o.metadata).registrantId) ?? str(o.client_reference_id), paymentIntentId: idOf(o.payment_intent) };
    return { ...base, kind: 'ticket', signal: checkout, keys };
  }
  const charge = chargeSignal(type, o);
  if (charge) {
    const keys = { paymentIntentId: idOf(o.payment_intent), registrantId: str(obj(o.metadata).registrantId) };
    return { ...base, kind: 'ticket', signal: charge, keys };
  }
  return { ...base, kind: 'other' };
}
