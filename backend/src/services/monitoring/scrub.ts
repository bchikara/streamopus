import { createHmac } from 'crypto';

/**
 * What may leave the server in an error report: nothing personal. Pure, so
 * the rules are checked without Sentry (__checks__/sentry-scrub.check.ts).
 *
 * - Text anywhere in the event (message, exception values, breadcrumbs,
 *   extras, tags) has email addresses, bearer/JWT tokens, long secrets in
 *   query strings, IP addresses and the path of stream push addresses
 *   (rtmp/rtmps/srt, where the stream key lives) replaced.
 * - Values under keys that name a person or a secret (email, name, token,
 *   password, ip, cookie, authorization...) are dropped whole.
 * - Request bodies, cookies, query strings and auth headers are removed; the
 *   person is kept by id only.
 * - Ids that point at a person's content (sessions, recordings) are sent as
 *   a keyed hash: the same id always gives the same tag, so reports group,
 *   but the tag cannot be turned back into the id.
 */

export const REDACTED = '[redacted]';

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const JWT = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g;
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi;
const SECRET_PARAM = /([?&;](?:token|access_token|refresh_token|key|secret|signature|sig|code|password|X-Amz-Signature|X-Amz-Credential)=)[^&\s#"']+/gi;
const IPV4 = /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g;
const IPV6 = /\b(?:[A-Fa-f0-9]{1,4}:){4,7}[A-Fa-f0-9]{1,4}\b/g;
/** A stream push address (rtmp, rtmps, srt) keeps its host; the path and any credentials carry the stream key. */
const STREAM_ADDRESS = /\b((?:rtmps?|srt):\/\/)(?:[^@\s/"'?#]*@)?([^\s/"'?#]+)[^\s"']*/gi;

/** Keys whose value is personal or secret whatever it looks like. */
const SECRET_KEY = /^(e-?mail|emails?|.*_email|.*Email|name|names|first_?name|last_?name|full_?name|display_?name|user_?name|userName|guestName|token|.*Token|.*_token|access_?token|password|pass(word)?Hash|secret|.*Secret|api_?key|apiKey|authorization|cookie|cookies|set-cookie|ip|ip_?address|ipAddress|x-forwarded-for|x-real-ip|phone|address|replyEmail|streamKey|stream_key|keyCipher|addUrls|removeUrls)$/i;

export function scrubText(s: string): string {
  return s
    .replace(STREAM_ADDRESS, `$1$2/${REDACTED}`)
    .replace(JWT, REDACTED)
    .replace(BEARER, `$1 ${REDACTED}`)
    .replace(SECRET_PARAM, `$1${REDACTED}`)
    .replace(EMAIL, REDACTED)
    .replace(IPV4, REDACTED)
    .replace(IPV6, REDACTED);
}

export const isSecretKey = (key: string): boolean => SECRET_KEY.test(key);

/** Deep copy with every string scrubbed and secret keys dropped. Depth-limited (cycles, huge payloads). */
export function scrubValue(v: unknown, depth = 0): unknown {
  if (typeof v === 'string') return scrubText(v);
  if (v === null || typeof v !== 'object') return v;
  if (depth > 6) return '[deep]';
  if (Array.isArray(v)) return v.slice(0, 50).map((x) => scrubValue(x, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    out[k] = isSecretKey(k) ? REDACTED : scrubValue(x, depth + 1);
  }
  return out;
}

/** A stable, irreversible tag for an id (HMAC-SHA256 with a server secret, first 12 hex). */
export function hashId(id: unknown, key: string): string | undefined {
  if (id === undefined || id === null || id === '') return undefined;
  return createHmac('sha256', `cue-monitoring:${key}`).update(String(id)).digest('hex').slice(0, 12);
}

/** The parts of a Sentry event this touches (structural, so the rules need no Sentry import). */
export interface ScrubbableEvent {
  message?: string;
  user?: { id?: string | number };
  request?: { url?: string; query_string?: unknown; cookies?: unknown; data?: unknown; headers?: Record<string, string>; env?: unknown };
  exception?: { values?: Array<{ value?: string }> };
  breadcrumbs?: Array<{ message?: string; data?: Record<string, unknown> }>;
  extra?: Record<string, unknown>;
  tags?: Record<string, unknown>;
  contexts?: Record<string, unknown>;
  server_name?: string;
}

const KEEP_HEADERS = new Set(['user-agent', 'content-type', 'content-length', 'accept', 'x-request-id', 'host']);

function scrubRequest(r: NonNullable<ScrubbableEvent['request']>): void {
  delete r.cookies;
  delete r.data;
  delete r.query_string;
  delete r.env;
  if (r.url) r.url = scrubText(r.url.split('?')[0]);
  if (r.headers) {
    const kept: Record<string, string> = {};
    for (const [k, v] of Object.entries(r.headers)) if (KEEP_HEADERS.has(k.toLowerCase())) kept[k] = scrubText(String(v));
    r.headers = kept;
  }
}

export function scrubBreadcrumb<B extends { message?: string; data?: Record<string, unknown> }>(b: B): B {
  if (b.message) b.message = scrubText(b.message);
  if (b.data) b.data = scrubValue(b.data) as Record<string, unknown>;
  return b;
}

/** Applied to every event before it is sent (Sentry beforeSend). Mutates and returns the event. */
export function scrubEvent<E extends ScrubbableEvent>(event: E): E {
  if (event.request) scrubRequest(event.request);
  if (event.user) event.user = event.user.id !== undefined ? { id: event.user.id } : {};
  if (event.message) event.message = scrubText(event.message);
  event.exception?.values?.forEach((x) => { if (x.value) x.value = scrubText(x.value); });
  event.breadcrumbs?.forEach((b) => scrubBreadcrumb(b));
  if (event.extra) event.extra = scrubValue(event.extra) as Record<string, unknown>;
  if (event.tags) event.tags = scrubValue(event.tags) as Record<string, unknown>;
  if (event.contexts) event.contexts = scrubValue(event.contexts) as Record<string, unknown>;
  delete event.server_name;
  return event;
}
