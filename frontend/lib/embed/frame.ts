/**
 * The embed's CSP frame-ancestors, asked of the API (GET /api/embed/<id>/frame,
 * backend utils/embedRules.ts frameAncestors) by middleware.ts on each load,
 * kept 30 seconds per embed in this server process. Fails closed: an unknown
 * id, a turned-off embed, a strange answer or an unreachable API is 'none',
 * so a page that cannot be checked is never framed.
 */

const TTL_MS = 30_000;
const MAX = 500;
const cache = new Map<string, { value: string; until: number }>();

/** Only the shapes the API can answer: '*', 'none', or a list of 'self' and https (http localhost in dev) origins. */
const SOURCE = /^('self'|https:\/\/(\*\.)?[a-z0-9.-]+(:\d{1,5})?|http:\/\/localhost(:\d{1,5})?)$/;
export function safeAncestors(raw: unknown): string {
  if (raw === '*' || raw === "'none'") return raw;
  if (typeof raw !== 'string' || raw.length > 4000) return "'none'";
  const parts = raw.split(' ').filter(Boolean);
  return parts.length > 0 && parts.every((p) => SOURCE.test(p)) ? parts.join(' ') : "'none'";
}

const apiBase = (): string => (process.env.API_INTERNAL_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000').replace(/\/$/, '');

export async function frameAncestorsFor(rawId: string): Promise<string> {
  const id = rawId.split('/')[0];
  if (!/^[A-Za-z0-9_-]{16}$/.test(id)) return "'none'";
  const now = Date.now();
  const hit = cache.get(id);
  if (hit && hit.until > now) return hit.value;
  try {
    const r = await fetch(`${apiBase()}/api/embed/${id}/frame`, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    if (!r.ok) return "'none'";
    const value = safeAncestors(((await r.json()) as { ancestors?: unknown }).ancestors);
    // Only real answers are kept: a slow or unreachable API fails closed for this load and is asked again next time.
    if (cache.size >= MAX) cache.clear();
    cache.set(id, { value, until: now + TTL_MS });
    return value;
  } catch {
    return "'none'";
  }
}
