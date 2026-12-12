import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import mongoose from 'mongoose';
import { env } from '../../config/env';

/**
 * A booking's manage link: /booking/<id>.<mac>, mac = HMAC-SHA256(secret,
 * "<id>.<nonce>"). The nonce lives on the booking, so the server can rebuild
 * the link for reminders; a new nonce ends every earlier link. Compared in
 * constant time. The secret is BOOKING_TOKEN_SECRET, else one derived from
 * JWT_SECRET (never JWT_SECRET itself).
 */

const secret = (): string => env.BOOKING_TOKEN_SECRET || createHmac('sha256', env.JWT_SECRET).update('cue-guest-booking-v1').digest('hex');

export const newNonce = (): string => randomBytes(18).toString('base64url');

const macOf = (id: string, nonce: string): string => createHmac('sha256', secret()).update(`${id}.${nonce}`).digest('base64url');

export const manageToken = (b: { _id: unknown; nonce: string }): string => `${String(b._id)}.${macOf(String(b._id), b.nonce)}`;

/** The booking id a token names, or null when it is not shaped like one. Nothing is trusted until `tokenMatches`. */
export function tokenId(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 120) return null;
  const m = /^([a-f0-9]{24})\.([A-Za-z0-9_-]{43})$/.exec(raw);
  return m && mongoose.Types.ObjectId.isValid(m[1]) ? m[1] : null;
}

export function tokenMatches(raw: string, b: { _id: unknown; nonce: string }): boolean {
  const want = Buffer.from(manageToken(b));
  const got = Buffer.from(raw);
  return want.length === got.length && timingSafeEqual(want, got);
}
