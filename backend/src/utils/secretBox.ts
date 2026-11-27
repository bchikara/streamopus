import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import { env } from '../config/env';

/**
 * Encrypts small secrets at rest with AES-256-GCM: saved stream keys, and
 * the access and refresh tokens of connected YouTube, TikTok, Instagram and Facebook accounts
 * (purpose 'platform-tokens'). The key comes from STREAM_KEY_SECRET
 * (required in production; platform tokens use SOCIAL_TOKEN_SECRET when it
 * is set); in development it is derived from JWT_SECRET so local setups
 * work without extra config. Format: base64(iv | authTag | ciphertext).
 */

export type BoxPurpose = 'stream-keys' | 'platform-tokens';

function key(purpose: BoxPurpose): Buffer {
  const base = env.STREAM_KEY_SECRET || `dev-only:${env.JWT_SECRET}`;
  const secret = purpose === 'platform-tokens' && env.SOCIAL_TOKEN_SECRET ? env.SOCIAL_TOKEN_SECRET : base;
  return createHash('sha256').update(secret).digest();
}

export function seal(plain: string, purpose: BoxPurpose = 'stream-keys'): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(purpose), iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

export function open(sealed: string, purpose: BoxPurpose = 'stream-keys'): string {
  const raw = Buffer.from(sealed, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key(purpose), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}
