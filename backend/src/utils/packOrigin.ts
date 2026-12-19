/**
 * Rules for PACK_CONTENT_ORIGIN (docs/THEME_PACKS.md 5.2): imported pack code
 * must run on a site of its own, so it can never share cookies or storage
 * with the app. Pure; checked by utils/__checks__/pack-files.check.ts.
 */

/** The last two labels of a host: a close enough "site" for the start-up check (cue.live, cuepack-usercontent.net). */
export function siteOf(host: string): string {
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host === 'localhost') return host;
  return host.split('.').slice(-2).join('.');
}

/** Why an origin cannot serve pack content beside this app, or null when it can. */
export function packOriginProblem(origin: string, frontendUrl: string, production: boolean): string | null {
  let u: URL, app: URL;
  try { u = new URL(origin); app = new URL(frontendUrl); } catch { return 'PACK_CONTENT_ORIGIN must be an address like https://cuepack-usercontent.net'; }
  if (u.origin !== origin) return 'PACK_CONTENT_ORIGIN must be an origin only (no path, no slash at the end)';
  if (production && u.protocol !== 'https:') return 'PACK_CONTENT_ORIGIN must use https in production';
  if (u.hostname === app.hostname) return 'PACK_CONTENT_ORIGIN must not be the app\'s own host';
  if (siteOf(u.hostname) === siteOf(app.hostname)) return 'PACK_CONTENT_ORIGIN must be on a domain of its own, not a subdomain of the app\'s domain';
  if (production && (u.hostname === 'localhost' || /^127\./.test(u.hostname))) return 'PACK_CONTENT_ORIGIN must be a public host in production';
  return null;
}

/** The checked origin; empty keeps imported packs off. A wrong one stops start-up. */
export function packOrigin(raw: string, frontendUrl: string, production: boolean): string {
  const origin = raw.trim().replace(/\/+$/, '');
  if (!origin) return '';
  const problem = packOriginProblem(origin, frontendUrl, production);
  if (problem) throw new Error(problem);
  return origin;
}
