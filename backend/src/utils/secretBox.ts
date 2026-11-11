import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import { env } from '../config/env';

/**
 * Encrypts small secrets at rest (saved stream keys) with AES-256-GCM. The key
 * comes from STREAM_KEY_SECRET (required in production); in development it is
 * derived from JWT_SECRET so local setups work without extra config.
 * Format: base64(iv | authTag | ciphertext).
 */

function key(): Buffer {
  return createHash('sha256').update(env.STREAM_KEY_SECRET || `dev-only:${env.JWT_SECRET}`).digest();
}

export function seal(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

export function open(sealed: string): string {
  const raw = Buffer.from(sealed, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}
