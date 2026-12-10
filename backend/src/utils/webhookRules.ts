import { randomBytes } from 'crypto';
import { signedHeader, verifyStripeSignature, type SignatureResult } from './billing/stripeSignature';

/**
 * Outgoing webhooks, the rules only (no database, no network): the events,
 * the signature (Stripe's scheme, the same code that checks Stripe's own
 * webhooks to us: `Cue-Signature: t=<unix>,v1=<hex HMAC-SHA256 of "t.body">`),
 * the retry schedule, when a failing endpoint is turned off, and the address
 * rules checked before any DNS lookup. services/webhooks/ applies them.
 */

export const WEBHOOK_EVENTS = ['recording.ready', 'transcript.ready', 'clips.ready', 'post.published', 'post.failed', 'webinar.registered', 'webinar.attended', 'webinar.replay_viewed', 'webinar.no_show'] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];
/** The test button's event; never subscribed to, always allowed. */
export const PING_EVENT = 'ping';

export const isWebhookEvent = (v: unknown): v is WebhookEvent => typeof v === 'string' && (WEBHOOK_EVENTS as readonly string[]).includes(v);

export const SIGNATURE_HEADER = 'Cue-Signature';
export const MAX_ENDPOINTS_PER_WORKSPACE = 10;

export const makeSecret = (bytes: Buffer = randomBytes(32)): string => `whsec_${bytes.toString('base64url')}`;

export const signatureHeader = (body: string, secret: string, timestampSec: number): string => signedHeader(body, secret, timestampSec);

/** What a receiver does; used by the checks and shown in the docs. */
export const verifySignature = (body: string, header: string | undefined, secret: string, nowMs: number = Date.now()): SignatureResult =>
  verifyStripeSignature(body, header, secret, nowMs);

/** Waits before attempt 2, 3, ...: 1 min, 5 min, 30 min, 2 h, 5 h, 10 h, 24 h (about 42 hours in all, like Stripe's few days). */
export const RETRY_WAITS_MS: readonly number[] = [60_000, 300_000, 1_800_000, 7_200_000, 18_000_000, 36_000_000, 86_400_000];
export const MAX_ATTEMPTS = RETRY_WAITS_MS.length + 1;

/** The wait after `attemptsMade` failed attempts (1 = after the first), times the test scale. */
export function retryWaitMs(attemptsMade: number, scale = 1): number {
  const i = Math.min(Math.max(attemptsMade, 1), RETRY_WAITS_MS.length) - 1;
  return Math.round(RETRY_WAITS_MS[i] * scale);
}

/** An endpoint failing for this long without one success is turned off (Stripe disables after days of failures). */
export const DISABLE_AFTER_MS = 3 * 86_400_000;

export const shouldDisable = (failingSince: Date | null | undefined, now: number): boolean =>
  Boolean(failingSince) && now - (failingSince as Date).getTime() >= DISABLE_AFTER_MS;

/** A 2xx is delivered; anything else (redirects included: they are never followed) is a failure. */
export const delivered = (status: number): boolean => status >= 200 && status < 300;

export type UrlVerdict = { ok: true; url: URL } | { ok: false; message: string };

/**
 * The address before DNS: https on 443 (any port and http only when local
 * test addresses are allowed), no user name or password, no fragment, a host
 * name. Where the name points is checked at save and again at every delivery
 * (services/webhooks/deliver.ts), connected to the checked address only.
 */
export function readEndpointUrl(raw: unknown, allowPrivate: boolean): UrlVerdict {
  if (typeof raw !== 'string' || raw.length > 2000) return { ok: false, message: 'Enter the full address that should receive events, starting with https://.' };
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return { ok: false, message: 'Enter the full address that should receive events, starting with https://.' }; }
  if (u.protocol !== 'https:' && !(allowPrivate && u.protocol === 'http:')) return { ok: false, message: 'Webhook addresses must start with https://.' };
  if (u.username || u.password) return { ok: false, message: 'Leave the user name and password out of the address; check the signature instead.' };
  if (!allowPrivate && u.port && u.port !== '443') return { ok: false, message: 'Webhook addresses must use the standard port (443).' };
  if (!u.hostname) return { ok: false, message: 'That address has no host name.' };
  u.hash = '';
  return { ok: true, url: u };
}

export function readEvents(raw: unknown): WebhookEvent[] | null {
  if (!Array.isArray(raw) || !raw.length || !raw.every(isWebhookEvent)) return null;
  return WEBHOOK_EVENTS.filter((e) => raw.includes(e));
}

/** The JSON body sent: Stripe-like envelope; `data` holds ids and plain fields only. */
export interface WebhookPayload { id: string; type: string; created: number; workspace_id: string; data: Record<string, unknown> }

/** At most this much of a receiver's answer is kept in the delivery log. */
export const RESPONSE_KEEP_CHARS = 500;
export const clipResponse = (text: string): string => (text.length > RESPONSE_KEEP_CHARS ? `${text.slice(0, RESPONSE_KEEP_CHARS)}…` : text);
