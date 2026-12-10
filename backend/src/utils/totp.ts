import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';

/**
 * Authenticator-app codes (TOTP, RFC 6238 over HOTP, RFC 4226): HMAC-SHA1,
 * 30-second steps, 6 digits, the parameters every authenticator app
 * (Google Authenticator, 1Password, Authy, Microsoft Authenticator) uses by
 * default. Secrets are 20 random bytes (160 bits, RFC 4226 section 4),
 * shown to the person as Base32 (RFC 4648) and in an otpauth:// link.
 *
 * Checking a code: the current step and one step either side (clock drift,
 * RFC 6238 section 5.2), every candidate compared in constant time, and only
 * a step later than the last one used, so a code works once
 * (`lastStep`; the caller stores the step it gets back atomically).
 *
 * Recovery codes: 10 single-use codes of 10 Base32 characters (50 bits)
 * shown as xxxxx-xxxxx; only their SHA-256 is kept. Pure; checked by
 * utils/__checks__/totp.check.ts against the RFC 6238 test vectors.
 */

export const STEP_SEC = 30;
export const DIGITS = 6;
export const DRIFT_STEPS = 1;
export const RECOVERY_COUNT = 10;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

/** Base32 to bytes; spaces, dashes, padding and case are ignored. Null for any other character. */
export function base32Decode(text: string): Buffer | null {
  const clean = text.toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = ALPHABET.indexOf(ch);
    if (i < 0) return null;
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** HOTP (RFC 4226 section 5.3) for one counter value. */
export function hotp(key: Buffer, counter: number, digits = DIGITS, algo: 'sha1' | 'sha256' | 'sha512' = 'sha1'): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac(algo, key).update(msg).digest();
  const offset = mac[mac.length - 1] & 0x0f;
  const bin = ((mac[offset] & 0x7f) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3];
  return String(bin % 10 ** digits).padStart(digits, '0');
}

export const stepAt = (ms: number): number => Math.floor(ms / 1000 / STEP_SEC);

export function totpAt(key: Buffer, ms: number, digits = DIGITS): string {
  return hotp(key, stepAt(ms), digits);
}

export const newTotpSecret = (): string => base32Encode(randomBytes(20));

/** Only digits, 6 of them, spaces allowed ("123 456"). */
export function cleanCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const c = raw.replace(/\s/g, '');
  return /^\d{6}$/.test(c) ? c : null;
}

const sameText = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/**
 * The step a code matches, or null. Every candidate is compared (no early
 * exit), and steps at or before `lastStep` never match (one use per step).
 */
export function matchTotp(secretB32: string, code: string, nowMs: number, lastStep: number | null | undefined): number | null {
  const key = base32Decode(secretB32);
  const clean = cleanCode(code);
  if (!key || !key.length || !clean) return null;
  const now = stepAt(nowMs);
  let found: number | null = null;
  for (let s = now - DRIFT_STEPS; s <= now + DRIFT_STEPS; s++) {
    const ok = sameText(hotp(key, s), clean);
    if (ok && found === null && (lastStep === null || lastStep === undefined || s > lastStep)) found = s;
  }
  return found;
}

/** otpauth://totp/Cue:<email>?secret=...&issuer=Cue (the Key URI format every authenticator app reads). */
export function otpauthUrl(secretB32: string, account: string, issuer = 'Cue'): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  const q = new URLSearchParams({ secret: secretB32, issuer, algorithm: 'SHA1', digits: String(DIGITS), period: String(STEP_SEC) });
  return `otpauth://totp/${label}?${q.toString()}`;
}

/** Recovery codes as shown: lower case, xxxxx-xxxxx. */
export function newRecoveryCodes(n = RECOVERY_COUNT): string[] {
  return Array.from({ length: n }, () => {
    const raw = base32Encode(randomBytes(7)).slice(0, 10).toLowerCase();
    return `${raw.slice(0, 5)}-${raw.slice(5)}`;
  });
}

/** A typed recovery code in its stored shape (no dash or spaces, lower case), or null when it cannot be one. */
export function cleanRecoveryCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const c = raw.toLowerCase().replace(/[\s-]/g, '');
  return /^[a-z2-7]{10}$/.test(c) ? c : null;
}

export const recoveryHash = (code: string): string => createHash('sha256').update(`cue-recovery:${code.toLowerCase().replace(/[\s-]/g, '')}`).digest('hex');

/** Index of the unused recovery code matching `hash`, compared in constant time over every entry; -1 when none. */
export function findRecovery(entries: Array<{ hash: string; usedAt?: Date | null }>, hash: string): number {
  let found = -1;
  entries.forEach((e, i) => {
    if (sameText(e.hash, hash) && !e.usedAt && found < 0) found = i;
  });
  return found;
}
