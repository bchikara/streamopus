/**
 * Whether a host is a workspace's verified custom domain, asked of the API
 * (GET /api/custom-domains/resolve, backend controllers/brandingController.ts)
 * by middleware.ts, kept briefly per host in this server process. Fails
 * closed: an unknown host, a strange answer or an unreachable API is "no",
 * so a page is never served on a host that could not be checked. Removing a
 * domain also stops the API answering on it at once (backend
 * middleware/customHost.ts), so a page served from this cache can load no data.
 */

/** A yes is kept 5 s, a no 30 s: a removed domain stops serving even its empty page within seconds. */
const YES_MS = 5_000;
const NO_MS = 30_000;
const MAX = 1000;
const cache = new Map<string, { ok: boolean; until: number }>();

const apiBase = (): string => (process.env.API_INTERNAL_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000').replace(/\/$/, '');

export async function hostVerified(host: string): Promise<boolean> {
  const h = host.toLowerCase().replace(/:\d+$/, '');
  if (!/^[a-z0-9.-]{3,253}$/.test(h)) return false;
  const now = Date.now();
  const hit = cache.get(h);
  if (hit && hit.until > now) return hit.ok;
  try {
    const r = await fetch(`${apiBase()}/api/custom-domains/resolve?host=${encodeURIComponent(h)}`, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    if (r.status !== 200 && r.status !== 404) return false;
    const ok = r.status === 200 && ((await r.json()) as { success?: unknown }).success === true;
    if (cache.size >= MAX) cache.clear();
    cache.set(h, { ok, until: now + (ok ? YES_MS : NO_MS) });
    return ok;
  } catch {
    return false;
  }
}
