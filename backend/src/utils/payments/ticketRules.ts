/**
 * Paid webinar tickets and paid replays, the rules only (no database, no
 * network), so every decision is checked in `__checks__/ticket-rules.check.ts`.
 *
 * Money model (docs/legal/OPEN_QUESTIONS.md 15): the creator's own Stripe
 * account sells the ticket (a direct charge, the creator is the seller of
 * record); Cue keeps an application fee. Cue stores ids, amounts and states
 * only; card and billing details stay at Stripe.
 */

export type RefundPolicy = 'ask' | 'until-start' | 'none';
export const REFUND_POLICIES: readonly RefundPolicy[] = ['ask', 'until-start', 'none'];

/** What the buyer reads under the Pay button. Cue does not enforce it: the creator refunds. */
export const REFUND_LINE: Record<RefundPolicy, string> = {
  ask: 'Refunds: ask the host.',
  'until-start': 'Full refund on request until the event starts.',
  none: 'No refunds, unless the event is cancelled.',
};

/** Currencies offered in the price picker (each has two decimal places, so amounts are cents). */
export const TICKET_CURRENCIES = ['usd', 'eur', 'gbp', 'cad', 'aud'] as const;
export type TicketCurrency = (typeof TICKET_CURRENCIES)[number];

/** Smallest and largest ticket, in cents. Stripe's own minimum is lower (50 cents in USD); 1.00 keeps the fee meaningful. */
export const MIN_PRICE_CENTS = 100;
export const MAX_PRICE_CENTS = 1_000_000;

export interface TicketSettings {
  enabled: boolean;
  /** In the currency's smallest unit (cents). */
  price: number;
  currency: TicketCurrency;
  refundPolicy: RefundPolicy;
  /** After the show, people can still buy access to the replay while it is available. */
  replaySales: boolean;
}

export const TICKET_DEFAULTS: TicketSettings = { enabled: false, price: 1000, currency: 'usd', refundPolicy: 'ask', replaySales: false };

const isCurrency = (v: unknown): v is TicketCurrency => typeof v === 'string' && (TICKET_CURRENCIES as readonly string[]).includes(v);

/** The host's ticket settings from a request body, or a plain message when a value is not allowed. */
export function sanitizeTickets(input: unknown, prev: TicketSettings): TicketSettings | string {
  if (typeof input !== 'object' || input === null) return 'Ticket settings are missing.';
  const b = input as Record<string, unknown>;
  const next: TicketSettings = { ...prev };
  if ('enabled' in b) next.enabled = b.enabled === true;
  if ('price' in b) {
    const p = typeof b.price === 'number' && Number.isFinite(b.price) ? Math.round(b.price) : NaN;
    if (!(p >= MIN_PRICE_CENTS && p <= MAX_PRICE_CENTS)) return `Set a price between ${MIN_PRICE_CENTS / 100} and ${MAX_PRICE_CENTS / 100}.`;
    next.price = p;
  }
  if ('currency' in b) { if (!isCurrency(b.currency)) return 'Pick one of the listed currencies.'; next.currency = b.currency; }
  if ('refundPolicy' in b) {
    if (!(REFUND_POLICIES as readonly unknown[]).includes(b.refundPolicy)) return 'Pick a refund policy.';
    next.refundPolicy = b.refundPolicy as RefundPolicy;
  }
  if ('replaySales' in b) next.replaySales = b.replaySales === true;
  return next;
}

/** Cue's fee in cents: a percentage of the ticket, rounded half up, never more than the ticket. */
export function applicationFee(priceCents: number, feePercent: number): number {
  if (!(feePercent > 0)) return 0;
  return Math.min(priceCents, Math.round((priceCents * feePercent) / 100));
}

/** "$12.50", "€9.00": for pages and emails. */
export function priceText(cents: number, currency: string, locale = 'en-US'): string {
  try { return new Intl.NumberFormat(locale, { style: 'currency', currency: currency.toUpperCase() }).format(cents / 100); } catch { return `${(cents / 100).toFixed(2)} ${currency.toUpperCase()}`; }
}

/*
 * A registrant's payment. No `payment` on the row = a free registration.
 * pending  -> checkout started, seat held, no watch link issued
 * paid     -> watch link issued and emailed
 * expired  -> checkout ran out unpaid (seat released)
 * failed   -> a delayed payment method failed (seat released)
 * refunded -> fully refunded (access ends, seat released)
 * disputed -> chargeback opened (access ends, seat released; back to paid if the creator wins)
 */
export type PaymentStatus = 'pending' | 'paid' | 'expired' | 'failed' | 'refunded' | 'disputed';

/** Only these registrants can open the watch page, get reminders, join the audience, earn certificates. */
export const hasAccess = (payment: { status?: PaymentStatus } | null | undefined): boolean => !payment?.status || payment.status === 'paid';

/** Mongo filter matching `hasAccess` (free rows have no payment status). */
export const ACCESS_FILTER: { $or: Array<Record<string, unknown>> } = { $or: [{ 'payment.status': { $exists: false } }, { 'payment.status': 'paid' }] };

/** Statuses that hold a seat against capacity. */
const HOLDS_SEAT: readonly PaymentStatus[] = ['pending', 'paid'];
export const holdsSeat = (s: PaymentStatus | undefined): boolean => !s || HOLDS_SEAT.includes(s);

/** What a Stripe event means for one paid registration. */
export type TicketSignal =
  | { kind: 'checkout-completed'; paid: boolean }
  | { kind: 'async-succeeded' }
  | { kind: 'async-failed' }
  | { kind: 'checkout-expired' }
  | { kind: 'refunded'; full: boolean }
  | { kind: 'dispute-opened' }
  | { kind: 'dispute-closed'; won: boolean };

export interface TicketStep {
  next: PaymentStatus;
  changed: boolean;
  /** Send the confirmation with the watch link. */
  confirm: boolean;
  /** +1 takes a seat back, -1 releases one, 0 nothing. */
  seat: -1 | 0 | 1;
}

const stay = (s: PaymentStatus): TicketStep => ({ next: s, changed: false, confirm: false, seat: 0 });
const move = (from: PaymentStatus, to: PaymentStatus): TicketStep => {
  const before = holdsSeat(from);
  const after = holdsSeat(to);
  return { next: to, changed: true, confirm: to === 'paid' && (from === 'pending' || from === 'expired' || from === 'failed'), seat: before === after ? 0 : after ? 1 : -1 };
};

/**
 * The state machine. Repeats and late or out-of-order events change nothing:
 * a refund never turns back into paid, an expiry after payment is ignored,
 * a second "completed" for a paid row sends no second email.
 */
export function stepTicket(cur: PaymentStatus, s: TicketSignal): TicketStep {
  switch (s.kind) {
    case 'checkout-completed':
      if (!s.paid) return stay(cur);
      return cur === 'pending' || cur === 'expired' ? move(cur, 'paid') : stay(cur);
    case 'async-succeeded':
      return cur === 'pending' || cur === 'expired' || cur === 'failed' ? move(cur, 'paid') : stay(cur);
    case 'async-failed':
      return cur === 'pending' ? move(cur, 'failed') : stay(cur);
    case 'checkout-expired':
      return cur === 'pending' ? move(cur, 'expired') : stay(cur);
    case 'refunded':
      return s.full && (cur === 'paid' || cur === 'disputed') ? move(cur, 'refunded') : stay(cur);
    case 'dispute-opened':
      return cur === 'paid' ? move(cur, 'disputed') : stay(cur);
    case 'dispute-closed':
      return s.won && cur === 'disputed' ? { ...move(cur, 'paid'), confirm: false } : stay(cur);
  }
}

/** How long a checkout holds a seat. Stripe allows 30 minutes to 24 hours. */
export const CHECKOUT_MINUTES = 30;

/**
 * Whether tickets can be sold for this page right now. Paid replays keep the
 * page open after the show while the replay can still be watched.
 */
export type SaleMode = 'live' | 'replay';
export function saleMode(o: { baseState: string; replaySales: boolean; replayEnabled: boolean; replayOpen: boolean; replayReady: boolean }): SaleMode | null {
  if (o.baseState === 'open') return 'live';
  if (o.baseState === 'ended' && o.replaySales && o.replayEnabled && o.replayOpen && o.replayReady) return 'replay';
  return null;
}
