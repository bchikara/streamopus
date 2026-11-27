/**
 * The page to come back to after an email link (sign up, verify, sign in),
 * stored with the verification token. Same rules as the frontend
 * lib/auth/safeRedirect.ts: only a path on this site; absolute URLs, `//host`,
 * backslashes, control characters, spaces and the sign-in pages are refused
 * (null). Check: __checks__/return-path.check.ts.
 */

const BASE = 'https://cue.invalid';
const AUTH_PAGES = /^\/(signin|login|signup)(\/|\?|#|$)/;

export function safeReturnPath(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2048) return null;
  if (!raw.startsWith('/') || raw.startsWith('//')) return null;
  if (/[\\\u0000-\u001f\u007f\s]/.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw, BASE);
  } catch {
    return null;
  }
  if (url.origin !== BASE) return null;
  const path = `${url.pathname}${url.search}${url.hash}`;
  if (!path.startsWith('/') || path.startsWith('//') || AUTH_PAGES.test(path)) return null;
  return path;
}

/** A sign-in link that comes back to `path` when there is a safe one. */
export function signinPathWith(path: string | null | undefined): string {
  const safe = safeReturnPath(path);
  return safe ? `/signin?redirect=${encodeURIComponent(safe)}` : '/signin';
}
