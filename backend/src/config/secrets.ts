import { env } from './env';

/**
 * Secrets that used to borrow JWT_SECRET (security review 2026-11-25, M5, L11,
 * L12). Each has its own variable now; JWT_SECRET is only the fallback, and
 * production says so loudly at start (server.ts logs `secretWarnings`).
 */

export interface SecretSettings {
  NODE_ENV: string;
  JWT_SECRET: string;
  WATCH_TOKEN_SECRET: string;
  PODCAST_STATS_SALT: string;
  PUBLIC_API_URL: string;
  /** Media server and local AI services (security review 2026-12-02); optional so older callers still type-check. */
  TEST_STREAM_RTMP_URL?: string;
  AUDIENCE_RTMP_URL?: string;
  MEDIA_PUBLISH_PASS?: string;
  TRANSCRIBE_PROVIDER?: string;
  AI_SERVICE_SECRET?: string;
}

/** The secret new watch links are signed with. */
export const watchSecretOf = (e: Pick<SecretSettings, 'JWT_SECRET' | 'WATCH_TOKEN_SECRET'>): string => e.WATCH_TOKEN_SECRET || e.JWT_SECRET;

/**
 * The secret links sent before WATCH_TOKEN_SECRET was set were signed with, while
 * it differs from the current one; null when there is nothing to carry over.
 */
export const legacyWatchSecretOf = (e: Pick<SecretSettings, 'JWT_SECRET' | 'WATCH_TOKEN_SECRET'>): string | null =>
  e.WATCH_TOKEN_SECRET && e.WATCH_TOKEN_SECRET !== e.JWT_SECRET ? e.JWT_SECRET : null;

export const podcastStatsSaltOf = (e: Pick<SecretSettings, 'JWT_SECRET' | 'PODCAST_STATS_SALT'>): string => e.PODCAST_STATS_SALT || e.JWT_SECRET;

export const watchSecret = (): string => watchSecretOf(env);
export const legacyWatchSecret = (): string | null => legacyWatchSecretOf(env);
export const podcastStatsSalt = (): string => podcastStatsSaltOf(env);

export interface SecretWarning { level: 'warn' | 'error'; message: string }

/** What production start-up should complain about. Nothing outside production. */
export function secretWarnings(e: SecretSettings): SecretWarning[] {
  if (e.NODE_ENV !== 'production') return [];
  const out: SecretWarning[] = [];
  if (!e.WATCH_TOKEN_SECRET) out.push({ level: 'warn', message: 'WATCH_TOKEN_SECRET is not set: webinar watch links are signed with JWT_SECRET, so rotating JWT_SECRET breaks them. Set it (old links keep working).' });
  if (!e.PODCAST_STATS_SALT) out.push({ level: 'warn', message: 'PODCAST_STATS_SALT is not set: podcast listener hashes use JWT_SECRET. Set its own value.' });
  if ((e.TEST_STREAM_RTMP_URL || e.AUDIENCE_RTMP_URL) && !e.MEDIA_PUBLISH_PASS) out.push({ level: 'error', message: 'MEDIA_PUBLISH_PASS is not set: pushes to the media server carry no publish login, so the production MediaMTX (deploy/mediamtx) refuses them. Set it to the server\'s publish password.' });
  if (e.TRANSCRIBE_PROVIDER === 'local' && !e.AI_SERVICE_SECRET) out.push({ level: 'error', message: 'AI_SERVICE_SECRET is not set: the transcription service refuses calls without it in production. Set the same value on both.' });
  if (!e.PUBLIC_API_URL) out.push({ level: 'error', message: 'PUBLIC_API_URL is not set: podcast feed and episode links cannot be built (the Host header is never trusted in production). Set it to the API\'s public https address.' });
  return out;
}

/**
 * The API's public address for feed links. PUBLIC_API_URL when set. Outside
 * production, the address the request came in on; in production the Host
 * header is never used (a forged one would be cached into the public feed),
 * so a missing PUBLIC_API_URL is an error.
 */
export function publicBaseOf(configured: string, production: boolean, from: { protocol: string; host: string | undefined }): string {
  if (configured) return configured;
  if (production) throw new Error('PUBLIC_API_URL is not set; feed links are not built from the Host header in production');
  return `${from.protocol}://${from.host ?? 'localhost'}`;
}
