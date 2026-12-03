/**
 * Keep a fresh access token for bearer calls: in localStorage, and an event so
 * the user profile and socket pick it up in this tab.
 *
 * The page never writes an `accessToken` cookie. The API sets the only one
 * (HTTP-only; with COOKIE_DOMAIN on the parent domain so this app's middleware
 * sees it when the API is on a sibling host). A readable cookie of the same
 * name meant two `accessToken` cookies on one request, which hung the studio
 * socket on 2026-07-20 (docs/security/COOKIE_DOMAIN_REVIEW.md).
 */
export function rememberToken(token: string): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem('token', token);
  forgetPageCookie();
  window.dispatchEvent(new Event('auth-token-changed'));
}

/**
 * Expires the readable `accessToken` cookie older versions of this page wrote
 * (host only, path /). Script cannot touch the API's HTTP-only cookie, so this
 * only ever removes the page's own copy.
 */
export function forgetPageCookie(): void {
  if (typeof document === 'undefined') return;
  if (!document.cookie.split(';').some((c) => c.trim().startsWith('accessToken='))) return;
  document.cookie = 'accessToken=; max-age=0; path=/';
}
