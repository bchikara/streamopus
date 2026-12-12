import { TICKET_CURRENCIES, type TicketCurrency } from './ticketRules';
import { RENEWAL_LEAD_DAYS, renewalDue } from '../../services/lifecycle/lifecycleRules';

/**
 * Fan memberships (Patreon tiers, YouTube channel memberships, Twitch subs):
 * a creator's monthly tiers, sold as Stripe subscriptions on the creator's
 * own account. Honest billing as for Cue's own plans: one-click cancel that
 * keeps access to the end of the paid month, a reminder 3 days before each
 * monthly renewal (never when set to end), and access ends when the period
 * does. Pure, checked in __checks__/money-rules.check.ts.
 */

export const MAX_TIERS = 5;
export const TIER_NAME_MAX = 60;
export const TIER_PERKS_MAX = 600;
export const TIER_MIN_CENTS = 100;
export const TIER_MAX_CENTS = 100_000;

export interface TierInput { name: string; price: number; currency: TicketCurrency; perks: string }

const clean = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');

/**
 * A new or changed tier. The price of a tier that already has members
 * cannot change (their subscriptions keep the old price; Patreon makes a new
 * tier too): `locked` refuses a price or currency change.
 */
export function sanitizeTier(input: unknown, prev: TierInput | null, locked = false): TierInput | string {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return 'Send a tier as {name, price, currency, perks}.';
  const b = input as Record<string, unknown>;
  if (Object.keys(b).some((k) => !['name', 'price', 'currency', 'perks'].includes(k))) return 'Only name, price, currency and perks can be set.';
  const name = b.name === undefined && prev ? prev.name : clean(b.name, TIER_NAME_MAX + 1);
  if (!name || name.length > TIER_NAME_MAX) return `Give the tier a name of up to ${TIER_NAME_MAX} characters.`;
  const price = b.price === undefined && prev ? prev.price : b.price;
  if (typeof price !== 'number' || !Number.isInteger(price) || price < TIER_MIN_CENTS || price > TIER_MAX_CENTS) return `The monthly price is between ${TIER_MIN_CENTS / 100} and ${TIER_MAX_CENTS / 100}.`;
  const currency = b.currency === undefined ? (prev?.currency ?? 'usd') : b.currency;
  if (typeof currency !== 'string' || !(TICKET_CURRENCIES as readonly string[]).includes(currency)) return `Currency must be one of ${TICKET_CURRENCIES.join(', ')}.`;
  const perks = b.perks === undefined && prev ? prev.perks : clean(b.perks, TIER_PERKS_MAX + 1);
  if (perks.length > TIER_PERKS_MAX) return `Perks are up to ${TIER_PERKS_MAX} characters.`;
  if (locked && prev && (price !== prev.price || currency !== prev.currency)) return 'This tier has members, so its price stays. Make a new tier for a new price.';
  return { name, price, currency: currency as TicketCurrency, perks };
}

export type MemberStatus = 'pending' | 'active' | 'past_due' | 'canceled' | 'expired';

/** Stripe's subscription status mapped onto ours. incomplete stays pending; unpaid/incomplete_expired end it. */
export function memberStatusOf(stripeStatus: string | undefined): MemberStatus | null {
  switch (stripeStatus) {
    case 'active': case 'trialing': return 'active';
    case 'past_due': return 'past_due';
    case 'canceled': case 'unpaid': case 'incomplete_expired': return 'canceled';
    case 'incomplete': case 'paused': return 'pending';
    default: return null;
  }
}

export interface MemberState { status: MemberStatus; currentPeriodEnd?: Date | null; cancelAtPeriodEnd?: boolean }

/**
 * Does this membership open members-only shows now? Active or a failed
 * renewal Stripe is still retrying (past_due, like Patreon's grace) opens;
 * a cancel set for the period end stops at that end even if Stripe's
 * deletion event has not arrived yet.
 */
export function memberHasAccess(m: MemberState | null | undefined, now: Date): boolean {
  if (!m) return false;
  if (m.status !== 'active' && m.status !== 'past_due') return false;
  if (m.cancelAtPeriodEnd && m.currentPeriodEnd && now.getTime() >= m.currentPeriodEnd.getTime()) return false;
  return true;
}

/** A renewal reminder is due (3 days before a monthly renewal), never for a membership set to end. */
export function memberReminderDue(m: MemberState, now: Date): boolean {
  return m.status === 'active' && !m.cancelAtPeriodEnd && renewalDue(m.currentPeriodEnd ?? undefined, RENEWAL_LEAD_DAYS.month, now);
}

/** Members-only settings on a webinar: on, and which tiers open it (none listed = any tier). */
export interface MembersOnly { only: boolean; tierIds: string[] }
export const MEMBERS_ONLY_DEFAULTS: MembersOnly = { only: false, tierIds: [] };

export function sanitizeMembersOnly(input: unknown, ownTierIds: string[]): MembersOnly | string {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return 'Send members-only as {only, tierIds}.';
  const b = input as Record<string, unknown>;
  if (Object.keys(b).some((k) => k !== 'only' && k !== 'tierIds')) return 'Only only and tierIds can be set.';
  if (typeof b.only !== 'boolean') return 'only is on or off.';
  const ids = b.tierIds === undefined ? [] : b.tierIds;
  if (!Array.isArray(ids) || ids.length > MAX_TIERS || !ids.every((x) => typeof x === 'string' && ownTierIds.includes(x))) return 'Pick tiers from your own list.';
  if (b.only && ownTierIds.length === 0) return 'Add a membership tier in Settings > Tips and members first.';
  return { only: b.only, tierIds: [...new Set(ids as string[])] };
}

/** A tier opens a show when the show takes any tier, or names this one. */
export const tierOpens = (mo: MembersOnly, tierId: string): boolean => mo.tierIds.length === 0 || mo.tierIds.includes(tierId);
