/**
 * COOKIE_DOMAIN (docs/DEPLOY.md section 5, docs/security/COOKIE_DOMAIN_REVIEW.md):
 * the parent domain the sign-in cookie is shared on when the web app and the
 * API sit on sibling hosts (app.<domain> and api.<domain>). Empty keeps the
 * cookie on the API's own host (local development, a single host).
 *
 * A wrong value fails at start-up instead of silently losing every sign-in:
 * browsers drop a cookie whose Domain does not contain the host that set it,
 * and refuse a public suffix outright.
 */

/** Hosting platforms whose subdomains belong to other customers (public suffixes): never a cookie domain. */
const SHARED_SUFFIXES = [
  'vercel.app', 'netlify.app', 'herokuapp.com', 'onrender.com', 'fly.dev', 'pages.dev', 'workers.dev',
  'github.io', 'azurewebsites.net', 'cloudfront.net', 'appspot.com', 'web.app', 'firebaseapp.com',
  'railway.app', 'up.railway.app', 'amplifyapp.com', 'ngrok.io', 'ngrok-free.app', 'trycloudflare.com',
];

const LABELS = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

export type CookieDomainVerdict = { ok: true; domain: string } | { ok: false; problem: string };

function hostOf(url: string): string | null {
  try { return new URL(url).hostname.toLowerCase(); } catch { return null; }
}

/** True when `host` is `domain` itself or one of its subdomains. */
export function hostUnder(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

/**
 * Unset in production: fine when the web app and the API share a host; with
 * the API on another host the web app would never see the sign-in cookie.
 */
function hostOnlyVerdict(frontendUrls: string, apiUrl: string): CookieDomainVerdict {
  const api = apiUrl.trim() ? hostOf(apiUrl.trim()) : null;
  const apps = frontendUrls.split(',').map((u) => hostOf(u.trim())).filter((h): h is string => Boolean(h));
  if (!api || apps.every((h) => h === api)) return { ok: true, domain: '' };
  return { ok: false, problem: `COOKIE_DOMAIN is required when the API (${api}) and the web app (${apps.join(', ')}) are on different hosts: set it to their shared parent domain (docs/DEPLOY.md section 5)` };
}

/**
 * Reads COOKIE_DOMAIN against the addresses it must cover: every web app
 * origin (FRONTEND_URL, comma separated) and the public API address when set.
 * Returns the domain without its leading dot (RFC 6265 ignores the dot).
 * In production an empty value is refused when the two are on different hosts.
 */
export function readCookieDomain(raw: string, frontendUrls: string, apiUrl: string, production = false): CookieDomainVerdict {
  const value = raw.trim().toLowerCase().replace(/^\./, '');
  if (!value) return production ? hostOnlyVerdict(frontendUrls, apiUrl) : { ok: true, domain: '' };
  if (!LABELS.test(value)) {
    return { ok: false, problem: `COOKIE_DOMAIN must be a parent domain such as .cue.example (at least two labels, no scheme, port or path), got "${raw}"` };
  }
  if (SHARED_SUFFIXES.some((s) => hostUnder(value, s))) {
    return { ok: false, problem: `COOKIE_DOMAIN "${raw}" is on a shared hosting domain; use your own domain` };
  }
  const hosts = [...frontendUrls.split(','), apiUrl].map((u) => u.trim()).filter(Boolean);
  for (const url of hosts) {
    const host = hostOf(url);
    if (!host) return { ok: false, problem: `COOKIE_DOMAIN check: "${url}" is not a URL` };
    if (!hostUnder(host, value)) {
      return { ok: false, problem: `COOKIE_DOMAIN "${raw}" does not contain ${host} (FRONTEND_URL / PUBLIC_API_URL): browsers would drop the sign-in cookie` };
    }
  }
  return { ok: true, domain: value };
}
