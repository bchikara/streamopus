/**
 * Pure rules for who counts as signed in (lib/auth/session.ts, contexts/UserProfileContext.tsx).
 *
 * A browser is signed in either with a token the page keeps (password, Google
 * or GitHub sign-in, guest join: localStorage) or only with the server's
 * HTTP-only cookies (a sign-in whose readable token is gone, e.g. Safari's
 * 7-day storage cap, cleared site storage, or any path that only set the
 * cookie). The page cannot read the cookie, so the server's answer decides:
 * a profile request that succeeds means signed in. The HTTP-only token is
 * never copied into readable storage to make a check pass.
 */

/** The 401 codes the API's `protect` answers with (backend middleware/authMiddleware.ts). */
export type AuthFailCode = 'signed-out' | 'token-expired';

export interface AuthView {
  /** A token is kept in localStorage. */
  stored: boolean;
  /** The server answered as signed in with the cookie alone. */
  cookie: boolean;
}

export const signedIn = (v: AuthView): boolean => v.stored || v.cookie;

/** Pages only a signed-in person can use; middleware.ts sends a visitor without the cookie to sign in. */
export const PROTECTED_PATHS = ['/dashboard', '/support', '/admin', '/dmca/counter'];

/** Pages where being signed out must not send anyone away (guests joining, signing in). */
export const STAY_ON = /^\/(signin|signup|join|forgot-password|reset-password|verify|verify-email|email-change)(\/|$)/;

/** Signed-in-only pages that check the sign-in in the page itself rather than in middleware.ts. */
const SIGNED_IN_PAGES = [...PROTECTED_PATHS, '/studio', '/editor'];

const under = (pathname: string, root: string): boolean => pathname === root || pathname.startsWith(`${root}/`);

/**
 * The server refused to renew: the sign-in is over. Go to sign in, or only
 * clear the stale cookies and stay? A sign-in this page knew of goes to sign
 * in from anywhere but STAY_ON. One it never learned of (a fresh load with an
 * expired cookie, the page saw only 401s) goes to sign in only from a
 * signed-in-only page, so a public page (a show, a booking page, an egress
 * overlay) is never taken away from a visitor who once signed in.
 */
export function afterSignInEnded(v: AuthView, pathname: string): 'sign-in' | 'clear' {
  if (STAY_ON.test(pathname)) return 'clear';
  if (signedIn(v) || SIGNED_IN_PAGES.some((root) => under(pathname, root))) return 'sign-in';
  return 'clear';
}

/** The sign-in page after an ended sign-in, bringing them back to where they were. */
export function expiredSignInUrl(pathname: string, search: string): string {
  return `/signin?expired=true&redirect=${encodeURIComponent(`${pathname}${search}`)}`;
}

/**
 * After a 401 from the API: renew the sign-in and try again? Yes for a sign-in
 * we know of, and for a stale credential the browser sent by itself (an
 * expired access cookie: the refresh cookie may still be good). Never for a
 * visitor who sent nothing, so a signed-out page costs no refresh call.
 */
export function renewAfter401(v: AuthView, code: unknown): boolean {
  if (signedIn(v)) return true;
  return code === 'token-expired';
}

/** Fields of a JWT payload, unverified (the server checks; this only reads timing and who). */
function payloadOf(token: string | null | undefined): Record<string, unknown> | null {
  if (!token) return null;
  try {
    const part = token.split('.')[1];
    if (!part) return null;
    const parsed: unknown = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** When a token stops working, in ms, or null when it cannot be read. */
export function expiresAt(token: string | null | undefined): number | null {
  const exp = payloadOf(token)?.exp;
  return typeof exp === 'number' ? exp * 1000 : null;
}

/** The account a token belongs to, or null. */
export function userIdOf(token: string | null | undefined): string | null {
  const p = payloadOf(token);
  const id = p?.userId ?? p?.id ?? p?.sub;
  return typeof id === 'string' && id ? id : null;
}

/** The next renewal time: the kept token's expiry, else the cookie sign-in's last known one. */
export function renewalDue(storedExp: number | null, cookieExp: number | null, earlyMs: number): number | null {
  const exp = storedExp ?? cookieExp;
  return exp === null ? null : exp - earlyMs;
}
