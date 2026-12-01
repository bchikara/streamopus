/**
 * Where to go after signing in: the `redirect` the page was sent with, but
 * only a path on this site. Anything that could leave the origin is refused
 * and replaced with the fallback: absolute URLs, protocol-relative `//host`,
 * backslash tricks (`/\host`, browsers read `\` as `/`), and control
 * characters or spaces (browsers strip tab/newline, so `/\t/host` becomes
 * `//host`). The answer is resolved against the origin and must stay on it.
 * Used by the sign-in page, /login and middleware.ts. Check: __checks__/safe-redirect.check.mjs.
 */

const FALLBACK = '/dashboard';
const BASE = 'https://cue.invalid';

/** Never send someone straight back to a sign-in page. */
const AUTH_PAGES = /^\/(signin|login|signup)(\/|\?|#|$)/;

export function safeRedirect(raw: string | null | undefined, fallback: string = FALLBACK): string {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2048) return fallback;
  if (!raw.startsWith('/') || raw.startsWith('//')) return fallback;
  if (/[\\\u0000-\u001f\u007f\s]/.test(raw)) return fallback;
  // The same characters percent-encoded (`/%09/host`): a later decode would turn them back into the trick.
  if (/%(?:[01][0-9a-f]|7f|5c)/i.test(raw)) return fallback;
  let url: URL;
  try {
    url = new URL(raw, BASE);
  } catch {
    return fallback;
  }
  if (url.origin !== BASE) return fallback;
  const path = `${url.pathname}${url.search}${url.hash}`;
  if (!path.startsWith('/') || path.startsWith('//') || AUTH_PAGES.test(path)) return fallback;
  return path;
}
