import { TICKET_CURRENCIES, type TicketCurrency } from './ticketRules';

/**
 * Tips (Ko-fi, Buy Me a Coffee, YouTube Super Chat): a viewer picks one of
 * the creator's preset amounts or types their own, adds an optional name and
 * message, and pays on Stripe's page on the creator's own account. Amounts
 * are always checked here on the server against the creator's settings; the
 * browser's number is a request, never trusted. Pure, checked in
 * __checks__/money-rules.check.ts.
 */

export const TIP_MIN_CENTS = 100;
export const TIP_MAX_CENTS = 50_000;
export const TIP_MAX_PRESETS = 4;
export const TIP_NAME_MAX = 40;
export const TIP_MESSAGE_MAX = 200;
export const TIP_DEFAULT_PRESETS = [300, 500, 1000, 2500];

export interface TipSettings {
  enabled: boolean;
  currency: TicketCurrency;
  /** Preset buttons, cents, ascending. */
  presets: number[];
  /** Live tips go to the studio's alert line (and on stream when the scene has an Alerts layer). */
  alerts: boolean;
}

export const TIP_DEFAULTS: TipSettings = { enabled: false, currency: 'usd', presets: [...TIP_DEFAULT_PRESETS], alerts: true };

const isCurrency = (v: unknown): v is TicketCurrency => typeof v === 'string' && (TICKET_CURRENCIES as readonly string[]).includes(v);
const centsOk = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= TIP_MIN_CENTS && v <= TIP_MAX_CENTS;

/** A settings PATCH: unknown keys refused, presets 1-4 whole-cent amounts within limits. */
export function sanitizeTipSettings(input: unknown, prev: TipSettings): TipSettings | string {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return 'Send tip settings as {enabled, currency, presets, alerts}.';
  const b = input as Record<string, unknown>;
  if (Object.keys(b).some((k) => !['enabled', 'currency', 'presets', 'alerts'].includes(k))) return 'Only enabled, currency, presets and alerts can be changed.';
  if (b.enabled !== undefined && typeof b.enabled !== 'boolean') return 'enabled is on or off.';
  if (b.alerts !== undefined && typeof b.alerts !== 'boolean') return 'alerts is on or off.';
  if (b.currency !== undefined && !isCurrency(b.currency)) return `Currency must be one of ${TICKET_CURRENCIES.join(', ')}.`;
  let presets = prev.presets;
  if (b.presets !== undefined) {
    if (!Array.isArray(b.presets) || b.presets.length < 1 || b.presets.length > TIP_MAX_PRESETS) return `Give 1 to ${TIP_MAX_PRESETS} amounts.`;
    if (!b.presets.every(centsOk)) return `Each amount is between ${TIP_MIN_CENTS / 100} and ${TIP_MAX_CENTS / 100}.`;
    presets = [...new Set(b.presets as number[])].sort((x, y) => x - y);
  }
  return {
    enabled: typeof b.enabled === 'boolean' ? b.enabled : prev.enabled,
    currency: isCurrency(b.currency) ? b.currency : prev.currency,
    presets,
    alerts: typeof b.alerts === 'boolean' ? b.alerts : prev.alerts,
  };
}

/** Stored settings read safely (defaults for anything missing or broken). */
export function tipSettingsOf(raw: unknown): TipSettings {
  const s = sanitizeTipSettings(raw && typeof raw === 'object' ? pick(raw as Record<string, unknown>) : {}, TIP_DEFAULTS);
  return typeof s === 'string' ? { ...TIP_DEFAULTS } : s;
}

function pick(r: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of ['enabled', 'currency', 'presets', 'alerts']) if (r[k] !== undefined && r[k] !== null) out[k] = Array.isArray(r[k]) ? [...(r[k] as unknown[])] : r[k];
  return out;
}

export type TipAmount = { ok: true; cents: number } | { ok: false; message: string };

/** The amount asked for: whole cents within the limits (a preset or a custom amount, both checked the same way). */
export function readTipAmount(v: unknown): TipAmount {
  if (typeof v !== 'number' || !Number.isFinite(v)) return { ok: false, message: 'Choose an amount.' };
  if (!Number.isInteger(v)) return { ok: false, message: 'Amounts are in whole cents.' };
  if (v < TIP_MIN_CENTS) return { ok: false, message: `The smallest tip is ${TIP_MIN_CENTS / 100}.` };
  if (v > TIP_MAX_CENTS) return { ok: false, message: `The largest tip is ${TIP_MAX_CENTS / 100}.` };
  return { ok: true, cents: v };
}

/** Cue's fee: a whole number of cents, never the whole amount (Stripe refuses a fee at or above the charge). */
export function platformFee(cents: number, percent: number): number {
  const fee = Math.round((cents * percent) / 100);
  return fee > 0 && fee < cents ? fee : 0;
}

export type TipStatus = 'pending' | 'paid' | 'expired' | 'failed' | 'refunded' | 'disputed';

export type TipSignal =
  | { kind: 'checkout-completed'; paid: boolean }
  | { kind: 'async-succeeded' }
  | { kind: 'async-failed' }
  | { kind: 'checkout-expired' }
  | { kind: 'refunded'; full: boolean }
  | { kind: 'dispute-opened' }
  | { kind: 'dispute-closed'; won: boolean };

/** The next status of a tip, or null when the signal changes nothing. `alert` = it just became paid. */
export function stepTip(cur: TipStatus, s: TipSignal): { next: TipStatus; alert: boolean } | null {
  switch (s.kind) {
    case 'checkout-completed':
      if (cur !== 'pending') return null;
      return s.paid ? { next: 'paid', alert: true } : null;
    case 'async-succeeded': return cur === 'pending' ? { next: 'paid', alert: true } : null;
    case 'async-failed': return cur === 'pending' ? { next: 'failed', alert: false } : null;
    case 'checkout-expired': return cur === 'pending' ? { next: 'expired', alert: false } : null;
    case 'refunded': return s.full && (cur === 'paid' || cur === 'disputed') ? { next: 'refunded', alert: false } : null;
    case 'dispute-opened': return cur === 'paid' ? { next: 'disputed', alert: false } : null;
    case 'dispute-closed': return cur === 'disputed' ? { next: s.won ? 'paid' : 'disputed', alert: false } : null;
  }
}

/** Money that counts in the creator's totals: paid tips only. */
export const COUNTED: readonly TipStatus[] = ['paid'];

export interface TipTotals { count: number; gross: number; fees: number; net: number }

export function tipTotals(rows: Array<{ status: TipStatus; amount: number; fee: number }>): TipTotals {
  const paid = rows.filter((r) => COUNTED.includes(r.status));
  const gross = paid.reduce((a, r) => a + r.amount, 0);
  const fees = paid.reduce((a, r) => a + r.fee, 0);
  return { count: paid.length, gross, fees, net: gross - fees };
}
