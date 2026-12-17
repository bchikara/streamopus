import { TICKET_CURRENCIES, type TicketCurrency } from './ticketRules';

/**
 * Sponsorships (YouTube Studio's paid promotion box, the FTC's Endorsement
 * Guides, Instagram's paid partnership label): a creator's brand deals and
 * the disclosure every post of sponsored content must carry. Pure; checked
 * in __checks__/sponsor-rules.check.ts.
 *
 * The disclosure rule: a post made from a show a deal covers, or from an
 * edit with a sponsor-read marker, gets "#ad" and "Paid partnership with
 * <brand>" plus the sponsor's link in its caption or description. The
 * person can reword the line but not remove it: any text that already says
 * #ad, #sponsored or "paid partnership" counts.
 */

export const SPONSOR_BRAND_MAX = 80;
export const SPONSOR_DELIVERABLES_MAX = 1000;
export const SPONSOR_LINK_MAX = 500;
export const MAX_DEALS = 200;

export interface DealInput {
  brand: string;
  deliverables: string;
  dueAt: number | null;
  amount: number;
  currency: TicketCurrency;
  paid: boolean;
  link: string;
  sessionIds: string[];
}

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const clean = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(CONTROL, '').trim().slice(0, max) : '');
const isCurrency = (v: unknown): v is TicketCurrency => typeof v === 'string' && (TICKET_CURRENCIES as readonly string[]).includes(v);
const OBJECT_ID = /^[a-f0-9]{24}$/i;

/** Only http(s) links, no credentials in them; '' clears it. */
export function cleanLink(v: unknown): string | null {
  const s = clean(v, SPONSOR_LINK_MAX);
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (u.username || u.password) return null;
    return u.toString();
  } catch { return null; }
}

export function sanitizeDeal(input: unknown, prev: DealInput | null): DealInput | string {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return 'Send the deal as {brand, deliverables, dueAt, amount, currency, paid, link, sessionIds}.';
  const b = input as Record<string, unknown>;
  const keys = ['brand', 'deliverables', 'dueAt', 'amount', 'currency', 'paid', 'link', 'sessionIds'];
  if (Object.keys(b).some((k) => !keys.includes(k))) return `Only ${keys.join(', ')} can be set.`;
  const brand = b.brand === undefined && prev ? prev.brand : clean(b.brand, SPONSOR_BRAND_MAX);
  if (!brand) return 'Name the brand.';
  const deliverables = b.deliverables === undefined && prev ? prev.deliverables : clean(b.deliverables, SPONSOR_DELIVERABLES_MAX);
  let dueAt = prev?.dueAt ?? null;
  if (b.dueAt !== undefined) {
    if (b.dueAt === null || b.dueAt === '') dueAt = null;
    else {
      const t = typeof b.dueAt === 'number' ? b.dueAt : Date.parse(String(b.dueAt));
      if (!Number.isFinite(t)) return 'Give the due date as a date.';
      dueAt = t;
    }
  }
  const amount = b.amount === undefined ? (prev?.amount ?? 0) : b.amount;
  if (typeof amount !== 'number' || !Number.isInteger(amount) || amount < 0 || amount > 100_000_000) return 'Give the fee in whole cents.';
  const currency = b.currency === undefined ? (prev?.currency ?? 'usd') : b.currency;
  if (!isCurrency(currency)) return `Currency must be one of ${TICKET_CURRENCIES.join(', ')}.`;
  if (b.paid !== undefined && typeof b.paid !== 'boolean') return 'paid is yes or no.';
  const link = b.link === undefined ? (prev?.link ?? '') : cleanLink(b.link);
  if (link === null) return 'The sponsor link must be a web address (https://...).';
  let sessionIds = prev?.sessionIds ?? [];
  if (b.sessionIds !== undefined) {
    if (!Array.isArray(b.sessionIds) || b.sessionIds.length > 50 || !b.sessionIds.every((x) => typeof x === 'string' && OBJECT_ID.test(x))) return 'Choose up to 50 shows.';
    sessionIds = [...new Set(b.sessionIds as string[])];
  }
  return { brand, deliverables, dueAt, amount, currency, paid: typeof b.paid === 'boolean' ? b.paid : (prev?.paid ?? false), link, sessionIds };
}

export type DealState = 'paid' | 'overdue' | 'due-soon' | 'open';

/** Where a deal stands: paid, past its due date unpaid, due within 7 days, or open. */
export function dealState(d: { paid: boolean; dueAt: number | null }, now: number): DealState {
  if (d.paid) return 'paid';
  if (d.dueAt !== null && d.dueAt < now) return 'overdue';
  if (d.dueAt !== null && d.dueAt - now <= 7 * 86_400_000) return 'due-soon';
  return 'open';
}

/** The sponsor behind a post: a brand (from a deal), or none named (an edit's sponsor-read marker with no deal). */
export interface SponsorTag { brand: string | null; link: string }

/** True when the words already disclose it, in the person's phrasing. */
export function saysSponsored(text: string): boolean {
  return /(^|\s)#(ad|sponsored|paidpartnership)\b/i.test(text) || /\bpaid partnership\b/i.test(text) || /\bsponsored by\b/i.test(text);
}

/** The disclosure line for a sponsor: "#ad Paid partnership with Brand: https://..." */
export function sponsorLine(s: SponsorTag): string {
  const who = s.brand ? `#ad Paid partnership with ${s.brand}` : '#ad Paid partnership';
  return s.link ? `${who}: ${s.link}` : who;
}

/**
 * The text with the disclosure first (the FTC asks for it where people see
 * it before "more"), unless it already discloses; the sponsor's link is
 * added at the end when the text does not carry it yet.
 */
export function withSponsorLine(text: string, s: SponsorTag): string {
  const t = text.trim();
  if (!saysSponsored(t)) return t ? `${sponsorLine(s)}\n\n${t}` : sponsorLine(s);
  if (s.link && !t.includes(s.link)) return `${t}\n\n${s.link}`;
  return t;
}

/** The text field of each platform that carries the line (the caption or description people read). */
export const SPONSOR_TEXT_KEY: Readonly<Record<string, string>> = {
  youtube: 'description', tiktok: 'caption', instagram: 'caption', facebook: 'description', linkedin: 'commentary', x: 'text',
};

/** One target's fields with the line applied, before its adapter checks them (a caption made too long is refused like any other). */
export function applySponsor(platform: string, raw: unknown, s: SponsorTag | null | undefined): Record<string, unknown> {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...(raw as Record<string, unknown>) } : {};
  const key = SPONSOR_TEXT_KEY[platform];
  if (!s || !key) return input;
  input[key] = withSponsorLine(typeof input[key] === 'string' ? (input[key] as string) : '', s);
  return input;
}
