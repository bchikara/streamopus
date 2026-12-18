import { createHash, timingSafeEqual } from 'crypto';

/**
 * A shared secret sent by one of Cue's own services (the transcription
 * service's progress calls). Compared in constant time. With no secret
 * configured the call is refused in production (fail closed; config/env also
 * requires it there) and let through in development, where the local
 * services run without one.
 */
export function sharedSecretOk(configured: string, sent: unknown, production: boolean): boolean {
  if (!configured) return !production;
  if (typeof sent !== 'string' || !sent) return false;
  const a = createHash('sha256').update(configured).digest();
  const b = createHash('sha256').update(sent).digest();
  return timingSafeEqual(a, b);
}
