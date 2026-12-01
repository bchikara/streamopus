/**
 * What may leave the browser in an error report: nothing personal. Used by
 * instrumentation-client.ts (beforeSend / beforeBreadcrumb) and the studio
 * panel boundaries. Mirrors the server's rules (backend
 * services/monitoring/scrub.ts): emails, bearer/JWT tokens, secret query
 * values, IP addresses and the path of stream push addresses (rtmp, rtmps,
 * srt: the stream key lives there) are replaced in text, keys naming a
 * person or a secret are dropped, URLs lose their query string (join links carry
 * tokens), and the person is kept by id only.
 * Checked by lib/monitoring/__checks__/scrub.check.mjs.
 */

export const REDACTED = '[redacted]';

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const JWT = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g;
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi;
const SECRET_PARAM = /([?&;#](?:token|access_token|refresh_token|key|secret|signature|sig|code|password|X-Amz-Signature|X-Amz-Credential)=)[^&\s#"']+/gi;
const IPV4 = /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g;
/** A stream push address (rtmp, rtmps, srt) keeps its host; the path and any credentials carry the stream key. */
const STREAM_ADDRESS = /\b((?:rtmps?|srt):\/\/)(?:[^@\s/"'?#]*@)?([^\s/"'?#]+)[^\s"']*/gi;
const SECRET_KEY = /^(e-?mail|emails?|.*Email|name|displayName|userName|guestName|firstName|lastName|fullName|token|.*Token|password|secret|apiKey|authorization|cookie|ip|ipAddress|phone|streamKey|stream_key|keyHint|handle)$/i;

export function scrubText(s: string): string {
  return s.replace(STREAM_ADDRESS, `$1$2/${REDACTED}`).replace(JWT, REDACTED).replace(BEARER, `$1 ${REDACTED}`).replace(SECRET_PARAM, `$1${REDACTED}`)
    .replace(EMAIL, REDACTED).replace(IPV4, REDACTED);
}

/** A URL without its query string or fragment (tokens live there), path scrubbed. */
export const scrubUrl = (u: string): string => scrubText(u.split(/[?#]/)[0]);

export function scrubValue(v: unknown, depth = 0): unknown {
  if (typeof v === 'string') return scrubText(v);
  if (v === null || typeof v !== 'object') return v;
  if (depth > 6) return '[deep]';
  if (Array.isArray(v)) return v.slice(0, 50).map((x) => scrubValue(x, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = SECRET_KEY.test(k) ? REDACTED : scrubValue(x, depth + 1);
  return out;
}

/** Short stable tag for an id (FNV-1a): groups reports by session without sending the id. */
export function hashTag(id: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  let g = 0x01000193 ^ id.length;
  for (let i = id.length - 1; i >= 0; i--) { g ^= id.charCodeAt(i); g = Math.imul(g, 0x811c9dc5) >>> 0; }
  return `${h.toString(16).padStart(8, '0')}${g.toString(16).padStart(8, '0')}`.slice(0, 12);
}

export interface BrowserEvent {
  message?: string;
  user?: { id?: string | number };
  request?: { url?: string; query_string?: unknown; cookies?: unknown; data?: unknown; headers?: Record<string, string> };
  exception?: { values?: Array<{ value?: string }> };
  breadcrumbs?: Array<{ message?: string; data?: Record<string, unknown> }>;
  extra?: Record<string, unknown>;
  tags?: Record<string, unknown>;
  contexts?: Record<string, unknown>;
}

export function scrubBreadcrumb<B extends { message?: string; data?: Record<string, unknown> }>(b: B): B {
  if (b.message) b.message = scrubText(b.message);
  if (b.data) {
    const d = { ...b.data };
    for (const k of ['url', 'from', 'to']) if (typeof d[k] === 'string') d[k] = scrubUrl(d[k] as string);
    b.data = scrubValue(d) as Record<string, unknown>;
  }
  return b;
}

export function scrubEvent<E extends BrowserEvent>(e: E): E {
  if (e.request) {
    delete e.request.cookies; delete e.request.data; delete e.request.query_string; delete e.request.headers;
    if (e.request.url) e.request.url = scrubUrl(e.request.url);
  }
  if (e.user) e.user = e.user.id !== undefined ? { id: e.user.id } : {};
  if (e.message) e.message = scrubText(e.message);
  e.exception?.values?.forEach((x) => { if (x.value) x.value = scrubText(x.value); });
  e.breadcrumbs?.forEach((b) => scrubBreadcrumb(b));
  if (e.extra) e.extra = scrubValue(e.extra) as Record<string, unknown>;
  if (e.tags) e.tags = scrubValue(e.tags) as Record<string, unknown>;
  if (e.contexts) e.contexts = scrubValue(e.contexts) as Record<string, unknown>;
  return e;
}
