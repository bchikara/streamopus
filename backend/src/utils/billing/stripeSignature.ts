import { createHmac, timingSafeEqual } from 'crypto';

/**
 * Stripe webhook signatures, as Stripe documents them (no SDK): the
 * `Stripe-Signature` header is `t=<unix seconds>,v1=<hex>[,v1=<hex>...]`
 * (v0 and other schemes are ignored); the signed text is `<t>.<raw body>`;
 * each v1 is HMAC-SHA256 of it keyed with the endpoint's secret (`whsec_...`,
 * used whole). A request is genuine when any v1 matches (secrets roll with an
 * overlap) and `t` is within the tolerance (default 300 s) of now, which stops
 * replays. Compared in constant time.
 */

export const DEFAULT_TOLERANCE_S = 300;

export type SignatureResult = { ok: true; timestamp: number } | { ok: false; reason: 'no-header' | 'malformed' | 'no-v1' | 'mismatch' | 'too-old' | 'no-secret' };

export function parseSignatureHeader(header: string): { timestamp: number | null; v1: string[] } {
  let timestamp: number | null = null;
  const v1: string[] = [];
  for (const part of header.split(',')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (key === 't' && /^\d+$/.test(value)) timestamp = Number(value);
    else if (key === 'v1' && /^[0-9a-f]+$/i.test(value)) v1.push(value.toLowerCase());
  }
  return { timestamp, v1 };
}

export function computeSignature(payload: string | Buffer, secret: string, timestamp: number): string {
  return createHmac('sha256', secret).update(`${timestamp}.`).update(payload).digest('hex');
}

/** A header as Stripe would send it (Stripe's own libraries build test headers the same way). */
export function signedHeader(payload: string | Buffer, secret: string, timestamp: number): string {
  return `t=${timestamp},v1=${computeSignature(payload, secret, timestamp)}`;
}

function sameHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

export function verifyStripeSignature(
  payload: string | Buffer, header: string | undefined, secret: string,
  nowMs: number = Date.now(), toleranceS: number = DEFAULT_TOLERANCE_S,
): SignatureResult {
  if (!secret) return { ok: false, reason: 'no-secret' };
  if (!header) return { ok: false, reason: 'no-header' };
  const { timestamp, v1 } = parseSignatureHeader(header);
  if (timestamp === null) return { ok: false, reason: 'malformed' };
  if (!v1.length) return { ok: false, reason: 'no-v1' };
  const expected = computeSignature(payload, secret, timestamp);
  if (!v1.some((s) => sameHex(s, expected))) return { ok: false, reason: 'mismatch' };
  if (toleranceS > 0 && Math.abs(nowMs / 1000 - timestamp) > toleranceS) return { ok: false, reason: 'too-old' };
  return { ok: true, timestamp };
}
