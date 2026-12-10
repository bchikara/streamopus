import { createHmac } from 'node:crypto';

/**
 * A small authenticator for the tests (RFC 6238 TOTP over RFC 4226 HOTP,
 * SHA-1, 30 s, 6 digits), written here from the RFCs and checked against the
 * RFC 6238 appendix B vector at load, so the e2e never reuses the backend's own
 * code to make the codes it checks. No authenticator package is installed
 * in this repo; this stands in for one.
 */

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function fromBase32(text: string): Buffer {
  let bits = '';
  for (const ch of text.toUpperCase().replace(/[^A-Z2-7]/g, '')) bits += ALPHABET.indexOf(ch).toString(2).padStart(5, '0');
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

function hotp(key: Buffer, counter: number, digits: number): string {
  const msg = Buffer.alloc(8);
  msg.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  msg.writeUInt32BE(counter >>> 0, 4);
  const h = createHmac('sha1', key).update(msg).digest();
  const o = h[19] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 10 ** digits).padStart(digits, '0');
}

/** The code an authenticator app shows for this Base32 secret, `stepsAhead` steps of 30 s from now. */
export function totp(secret: string, stepsAhead = 0, now = Date.now()): string {
  return hotp(fromBase32(secret), Math.floor(now / 30_000) + stepsAhead, 6);
}

// RFC 6238 appendix B: SHA-1, T = 59 s, 8 digits -> 94287082.
if (hotp(Buffer.from('12345678901234567890'), Math.floor(59 / 30), 8) !== '94287082') throw new Error('e2e TOTP helper does not match RFC 6238');
