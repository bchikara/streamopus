import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import type { RawAlert } from '../sources';
import { num, parseJson, rec, str } from './common';

/**
 * Ko-fi alerts by webhook: Ko-fi POSTs a form with one field, `data`, a JSON
 * string carrying `verification_token`, `type` (Donation, Subscription,
 * Commission, Shop Order), `from_name`, `amount`, `currency`, `message`,
 * `is_public` and `kofi_transaction_id`. Ko-fi signs nothing, so the check is
 * the verification token the host pasted from Ko-fi (Settings > API >
 * Webhooks), compared in constant time, plus a random id in the address that
 * names whose hook it is. Ko-fi resends until it gets a 200, so a wrong
 * token is 401 and everything else (not live, not an alert) is 200.
 * A supporter who asked to stay private shows as "Someone", without their
 * message.
 * OWNER-CONFIRM: payload fields per help.ko-fi.com "Webhooks" on 2026-11-27.
 */

/** 128 random bits for the webhook address. */
export const newHookId = (): string => randomBytes(16).toString('hex');
export const isHookId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{32}$/.test(v);

/** Ko-fi verification tokens are UUIDs; accept any plain token of sane length. */
export const isKofiToken = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9-]{8,100}$/.test(v.trim());

export interface KofiPayload { token: string; data: Record<string, unknown> }

/** The `data` form field (or a JSON body with it), parsed; null when it is not a Ko-fi payload. */
export function parseKofiBody(body: unknown): KofiPayload | null {
  const b = rec(body);
  const data = typeof b.data === 'string' ? rec(parseJson(b.data)) : rec(b.data);
  const token = str(data.verification_token);
  return token ? { token, data } : null;
}

const digest = (s: string): Buffer => createHash('sha256').update(s).digest();

/** Constant-time comparison of the pasted token and the one Ko-fi sent. */
export const kofiTokenMatches = (expected: string, got: string): boolean => Boolean(expected) && timingSafeEqual(digest(expected.trim()), digest(got.trim()));

/** One Ko-fi payment into a raw alert; null for anything that is not one. */
export function mapKofi(data: Record<string, unknown>): RawAlert | null {
  const isPublic = data.is_public !== false;
  const name = isPublic ? str(data.from_name) || 'Someone' : 'Someone';
  const message = isPublic ? str(data.message) || undefined : undefined;
  const amount = num(data.amount);
  const currency = str(data.currency) || undefined;
  const eventId = str(data.kofi_transaction_id) || str(data.message_id) || undefined;
  switch (str(data.type)) {
    case 'Donation':
    case 'Commission':
      return { kind: 'tip', name, amount, currency, message, eventId };
    case 'Shop Order':
      return { kind: 'tip', name, amount, currency, message: message ?? 'Bought from the shop', eventId };
    case 'Subscription': {
      const tier = str(data.tier_name);
      const first = data.is_first_subscription_payment === true;
      return { kind: 'subscribe', name, amount: 1, message: message ?? (first ? `Became a member${tier ? ` (${tier})` : ''}` : `Renewed${tier ? ` ${tier}` : ''}`), eventId };
    }
    default: return null;
  }
}
