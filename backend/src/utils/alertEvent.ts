import { maskProfanity } from './alertGuard';

/**
 * One stream event that can become an on-screen alert, the same shape
 * whatever sent it: a test from the studio's Alerts card today, platform
 * adapters later (services/alerts/sources.ts). Names and messages are
 * cleaned here once (control characters dropped, capped, rude words masked),
 * so every renderer and the read-aloud voice get the same safe text. Pure.
 */

export const ALERT_KINDS = ['follow', 'subscribe', 'tip', 'raid', 'command'] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];
export const ALERT_SOURCES = ['test', 'twitch', 'youtube', 'streamlabs', 'streamelements', 'kofi', 'cue'] as const;
export type AlertSource = (typeof ALERT_SOURCES)[number];

export interface AlertEvent {
  id: string;
  kind: AlertKind;
  /** Who did it: the follower, subscriber, tipper, raiding channel or chatter. */
  name: string;
  /** Tip amount, raid size or months subscribed; absent when the kind has none. */
  amount?: number;
  /** ISO 4217 code for a tip, e.g. USD. */
  currency?: string;
  /** A tip's note or the chat command used. */
  message?: string;
  source: AlertSource;
  /** Server time it arrived, ms. */
  at: number;
}

export const ALERT_LIMITS = { name: 40, message: 200, amount: 10_000_000 } as const;

const TEST_DEFAULTS: Record<AlertKind, { name: string; amount?: number; currency?: string; message?: string }> = {
  follow: { name: 'Test viewer' },
  subscribe: { name: 'Test viewer', amount: 1 },
  tip: { name: 'Test viewer', amount: 5, currency: 'USD', message: 'Great show!' },
  raid: { name: 'Test channel', amount: 12 },
  command: { name: 'Test viewer', message: '!hello' },
};

// Control, zero-width and direction characters (as escapes, so the file stays plain ASCII).
const HIDDEN = new RegExp('[\\u0000-\\u001f\\u007f-\\u009f\\u200b-\\u200f\\u2028-\\u202e\\u2060-\\u206f\\ufeff]', 'g');

/** Printable text on one line: control and zero-width characters out, spaces collapsed. */
export function cleanLine(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  const flat = v.replace(HIDDEN, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(flat).slice(0, max).join('').trim();
}

const amountOf = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(ALERT_LIMITS.amount, Math.round(v * 100) / 100) : undefined);
const currencyOf = (v: unknown): string | undefined => (typeof v === 'string' && /^[A-Za-z]{3}$/.test(v) ? v.toUpperCase() : undefined);

export type ParsedAlert = { ok: true; event: AlertEvent } | { ok: false; message: string };

/** Any source's raw event into the normalized shape; `id` and `now` come from the caller so this stays pure. */
export function normalizeAlert(raw: unknown, source: AlertSource, id: string, now: number): ParsedAlert {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, message: 'An alert needs a kind' };
  const r = raw as Record<string, unknown>;
  if (!ALERT_KINDS.includes(r.kind as AlertKind)) return { ok: false, message: `Alert kind must be one of ${ALERT_KINDS.join(', ')}` };
  const kind = r.kind as AlertKind;
  const name = maskProfanity(cleanLine(r.name, ALERT_LIMITS.name)).text;
  if (!name) return { ok: false, message: 'An alert needs a name' };
  const message = maskProfanity(cleanLine(r.message, ALERT_LIMITS.message)).text;
  const amount = amountOf(r.amount);
  const currency = kind === 'tip' ? currencyOf(r.currency) : undefined;
  return {
    ok: true,
    event: { id, kind, name, source, at: now, ...(amount !== undefined ? { amount } : {}), ...(currency ? { currency } : {}), ...(message ? { message } : {}) },
  };
}

/** The studio's "Send test" body: only the kind is needed, the rest gets believable defaults. */
export function parseTestAlert(body: unknown, id: string, now: number): ParsedAlert {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  if (!ALERT_KINDS.includes(b.kind as AlertKind)) return { ok: false, message: `Alert kind must be one of ${ALERT_KINDS.join(', ')}` };
  const d = TEST_DEFAULTS[b.kind as AlertKind];
  const pick = (v: unknown, dflt: unknown) => (v === undefined || v === null || v === '' ? dflt : v);
  return normalizeAlert({ kind: b.kind, name: pick(b.name, d.name), amount: pick(b.amount, d.amount), currency: pick(b.currency, d.currency), message: pick(b.message, d.message) }, 'test', id, now);
}
