/**
 * White label and custom domains on the web side (adv-white-label,
 * adv-cdn-custom). Pure: no React, no fetch, so middleware.ts can use it and
 * the check in __checks__/custom-host.check.mjs can run it.
 */

/** What a public page gets from the API (backend services/whiteLabel/whiteLabel.ts publicWhiteLabel). */
export interface WhiteLabelLook { name: string; favicon: string; logo: string }

/** The pages a workspace's custom domain serves (backend utils/customDomainRules.ts CUSTOM_PAGE_PREFIXES). */
export const CUSTOM_PAGE_PREFIXES = ['/register/', '/watch/', '/embed/', '/tip/', '/members/', '/certificate/'] as const;

/** What the pages need besides themselves: Next's own files and the public folder's fonts and pictures. */
const ASSETS = /^\/(_next\/|fonts\/|favicon\.ico$|icon\.svg$|apple-icon\.png$)/;

export function customPathServed(pathname: string): boolean {
  return CUSTOM_PAGE_PREFIXES.some((p) => pathname.startsWith(p)) || ASSETS.test(pathname);
}

/**
 * Cue's own web hosts (NEXT_PUBLIC_APP_HOSTS, comma-separated). Custom
 * domains are on only when it is set; then any other host with a dot that is
 * not an address is a custom domain. Localhost, addresses and single-label
 * names (containers) are always Cue's own.
 */
export function appHosts(raw: string | undefined): string[] {
  return (raw ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
}

export function isCustomHost(hostname: string, own: string[]): boolean {
  if (own.length === 0) return false;
  const h = hostname.toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
  if (!h || !h.includes('.') || h === 'localhost' || h.endsWith('.localhost') || /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.startsWith('[')) return false;
  return !own.includes(h);
}

/** In the browser: this page is on a workspace's custom domain. */
export function onCustomHost(): boolean {
  return typeof window !== 'undefined' && isCustomHost(window.location.hostname, appHosts(process.env.NEXT_PUBLIC_APP_HOSTS));
}

/** Only a stored upload (/api/setups/assets/<file>) may be the icon; anything else is dropped. */
export const safeIcon = (v: unknown): string => (typeof v === 'string' && /^\/api\/setups\/assets\/[\w.-]+$/.test(v) ? v : '');
