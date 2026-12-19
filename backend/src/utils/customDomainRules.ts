import { readDomain } from './ssoRules';

/**
 * Custom domains (adv-cdn-custom), the rules only (no database, no network):
 * which hostnames a workspace may claim, which hosts are Cue's own, what a
 * custom host may reach, and whether the DNS records found prove the setup.
 * services/customDomains/ applies them; __checks__/custom-domain-rules.check.ts
 * pins them.
 *
 * Patterns: Vercel's and Netlify's domain setup (a subdomain pointed at the
 * platform by CNAME, ownership proved by a TXT record, status per domain),
 * Cloudflare for SaaS's custom hostnames (the platform only answers for a
 * hostname it has verified), Caddy's on-demand TLS "ask" endpoint.
 */

/** A hostname as typed ("Live.Acme.com", "https://live.acme.com/") to its plain form, or null. Subdomains only: a CNAME cannot sit on a bare domain. */
export function readCustomHost(raw: unknown): string | null {
  const d = readDomain(raw);
  if (!d || d.split('.').length < 3) return null;
  return d;
}

/** Test and local names nobody may point at Cue. */
const RESERVED = /\.(test|invalid|localhost|example|local|internal|lan|home|corp|onion)$/;

export interface OwnHosts {
  /** Exact hostnames that are Cue's own (the app, the API, the pack origin, the CNAME target, APP_HOSTS). */
  exact: ReadonlySet<string>;
  /** Parent domains whose every subdomain is Cue's (COOKIE_DOMAIN). */
  parents: readonly string[];
}

/** The hostname of a URL, lower case, or ''. */
export function hostOfUrl(u: string): string {
  try { return new URL(u.trim()).hostname.toLowerCase().replace(/^\[|\]$/g, ''); } catch { return ''; }
}

export function ownHostsFrom(o: { frontendUrls: string; publicApiUrl: string; packOrigin: string; cookieDomain: string; target: string; extra: string }): OwnHosts {
  const exact = new Set<string>();
  for (const u of o.frontendUrls.split(',')) { const h = hostOfUrl(u); if (h) exact.add(h); }
  for (const u of [o.publicApiUrl, o.packOrigin]) { const h = hostOfUrl(u); if (h) exact.add(h); }
  for (const h of o.extra.split(',')) { const v = h.trim().toLowerCase(); if (v) exact.add(v); }
  const target = o.target.trim().toLowerCase().replace(/\.$/, '');
  if (target) exact.add(target);
  const parent = o.cookieDomain.trim().toLowerCase().replace(/^\./, '');
  return { exact, parents: parent ? [parent] : [] };
}

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

/**
 * Whether a request's host is one of Cue's own: listed, under COOKIE_DOMAIN,
 * an address, localhost, or a single-label name (a container like `backend`
 * or a load balancer's health check). Anything else is a custom host.
 */
export function isOwnHost(host: string, own: OwnHosts): boolean {
  if (!host) return true;
  if (own.exact.has(host)) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || IPV4.test(host) || host.includes(':')) return true;
  if (!host.includes('.')) return true;
  return own.parents.some((p) => host === p || host.endsWith(`.${p}`));
}

/** The Host header as a bare lower-case hostname: port, trailing dot and IPv6 brackets dropped; '' when it is not one. */
export function hostOfHeader(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length > 300) return '';
  let h = raw.trim().toLowerCase();
  if (h.startsWith('[')) return h.slice(1, h.indexOf(']') > 0 ? h.indexOf(']') : undefined);
  h = h.replace(/:\d+$/, '').replace(/\.$/, '');
  return /^[a-z0-9.-]+$/.test(h) ? h : '';
}

export type ClaimVerdict = { ok: true } | { ok: false; message: string };

/** Whether a workspace may claim this hostname: never one of Cue's own, a reserved name, or an address. */
export function claimVerdict(host: string, own: OwnHosts): ClaimVerdict {
  if (RESERVED.test(host)) return { ok: false, message: 'Use a real domain you own, like live.acme.com.' };
  if (isOwnHost(host, own)) return { ok: false, message: 'That address belongs to Cue. Use a domain you own.' };
  for (const h of own.exact) {
    if (h.includes('.') && host.endsWith(`.${h}`)) return { ok: false, message: 'That address belongs to Cue. Use a domain you own.' };
  }
  return { ok: true };
}

/** Whether the CNAME answers point the host at Cue's target (one level, as DNS answers it). */
export function cnamePoints(records: string[], target: string): boolean {
  const want = target.trim().toLowerCase().replace(/\.$/, '');
  return Boolean(want) && records.some((r) => r.trim().toLowerCase().replace(/\.$/, '') === want);
}

/**
 * What a custom host may reach on the API: the public pages' own calls and
 * nothing else (no sign-in, no settings, no API keys). Paths are matched on
 * the request path after /api.
 */
const PUBLIC_API: ReadonlyArray<RegExp> = [
  /^\/webinars\/public\//,
  /^\/webinars\/watch\//,
  /^\/webinars\/certificates\//,
  /^\/embed\/[A-Za-z0-9_-]{16}(\/|$)/,
  /^\/money\/public\//,
  /^\/money\/member\//,
  /^\/setups\/assets\/[\w.-]+$/,
  /^\/trust\/reports$/,
];

const READ = new Set(['GET', 'HEAD']);

export function customPathAllowed(path: string, method = 'GET'): boolean {
  if (path === '/health/live') return READ.has(method);
  if (!path.startsWith('/api/')) return false;
  // Express matches routes without regard to case, so the lists are read on the lower-cased path:
  // '/money/public/PRODUCTS/x' reaches the products route and must meet its refusal.
  const rest = path.slice(4).toLowerCase();
  // Stored pictures are only read here; their upload routes share the prefix.
  if (/^\/setups\/assets\//.test(rest)) return READ.has(method) && PUBLIC_API.some((re) => re.test(rest));
  // Products and pay-per-view are not scoped to the domain's workspace yet, so they are never served on a
  // custom host (their pages /p and /buy are not in CUSTOM_PAGE_PREFIXES either). Guest booking is not listed at all.
  if (/^\/money\/public\/products(\/|$)/.test(rest)) return false;
  return PUBLIC_API.some((re) => re.test(rest));
}

/** The web pages a custom host serves (frontend middleware.ts keeps the same list). */
export const CUSTOM_PAGE_PREFIXES = ['/register/', '/watch/', '/embed/', '/tip/', '/members/', '/certificate/'] as const;
