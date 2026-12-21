import { apiOrigin } from '@/lib/api-config';
import { logger } from '@/lib/logger';
import { rememberToken } from './rememberToken';
import { afterSignInEnded, expiredSignInUrl, expiresAt, renewAfter401, renewalDue, signedIn, userIdOf, type AuthView } from './sessionRules';

/**
 * Keeps a sign-in alive. The access token lasts 15 minutes; the server's
 * refresh cookie (HTTP-only, single use, replaced on every renewal) trades
 * for a new one. This renews shortly before expiry while the tab is open,
 * again when the tab comes back after sleep, and once after any 401 from
 * the API, then retries that request. Renewals are shared, so many failing
 * calls cost one refresh.
 *
 * A sign-in held only in the HTTP-only cookies (no token in localStorage) is
 * a sign-in too (lib/auth/sessionRules.ts): the user profile reports it with
 * noteCookieSession, it renews the same way, and its renewed token is only
 * read for its expiry, never kept where scripts can read it.
 *
 * When the server refuses the refresh (the sign-in really ended: expired,
 * signed out elsewhere, password changed), the person is signed out at once
 * and sent to sign in, instead of every page failing with "didn't load".
 * A network failure is not an ended sign-in: nothing happens then.
 */

/** Fired when the cookie-only sign-in starts, ends, or is renewed (socket, renewal timer). */
export const COOKIE_SESSION_EVENT = 'cue:cookie-session';

const EARLY_MS = 2 * 60 * 1000;
let inflight: Promise<boolean> | null = null;
let ending = false;
/** The account signed in by cookie only, and when its access token runs out (ms), as last seen. */
let cookieUser: string | null = null;
let cookieExp: number | null = null;

/**
 * The server said the sign-in is over: clear it here and on the server, then
 * go to sign in, once. This holds when the page never learned who was signed
 * in, too: a fresh load with an expired access cookie only ever sees 401s, and
 * returning early then left /dashboard stuck on "Taking you to sign in" while
 * middleware.ts bounced /signin back to /dashboard on the stale cookie.
 */
function endSession(): void {
  if (ending || typeof window === 'undefined') return;
  ending = true;
  const { pathname, search } = window.location;
  const next = afterSignInEnded(view(), pathname);
  // Read by the sign-in page, whichever redirect gets there first.
  if (next === 'sign-in') { try { sessionStorage.setItem('cue:signed-out', 'expired'); } catch { /* private mode */ } }
  localStorage.removeItem('token');
  setCookieSession(null, null);
  window.dispatchEvent(new Event('auth-token-changed'));
  // The server clears its sign-in cookies first: with a stale access cookie left
  // behind, the sign-in page would bounce straight back here. Capped at 3 s.
  const cleared = nativeFetch(`${apiOrigin()}/api/auth/logout`, { method: 'POST', credentials: 'include' }).catch(() => undefined);
  const capped = new Promise((resolve) => { window.setTimeout(resolve, 3000); });
  void Promise.race([cleared, capped]).then(() => {
    if (next === 'clear') { ending = false; return; }
    window.location.replace(expiredSignInUrl(pathname, search));
  });
}

const storedToken = () => (typeof window === 'undefined' ? null : localStorage.getItem('token'));

const view = (): AuthView => ({ stored: Boolean(storedToken()), cookie: cookieUser !== null });

function setCookieSession(user: string | null, exp: number | null): void {
  if (user === cookieUser && exp === cookieExp) return;
  cookieUser = user;
  cookieExp = user ? exp : null;
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(COOKIE_SESSION_EVENT));
}

/** The account signed in with the HTTP-only cookie alone, or null. */
export function cookieSessionUser(): string | null {
  return cookieUser;
}

/**
 * What the server said about this browser without a kept token: signed in as
 * `userId`, or not signed in (null). A kept token takes precedence. The first
 * time a cookie sign-in is seen its expiry is unknown, so it is renewed once
 * now, which also schedules the renewals after it.
 */
export function noteCookieSession(userId: string | null): void {
  const user = userId && !storedToken() ? userId : null;
  const known = user !== null && user === cookieUser;
  setCookieSession(user, known ? cookieExp : null);
  if (user && cookieExp === null) void refreshSession();
}

/** Trades the refresh cookie for a new access token. False when the sign-in has ended. */
export function refreshSession(): Promise<boolean> {
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const res = await nativeFetch(`${apiOrigin()}/api/auth/refresh`, { method: 'POST', credentials: 'include' });
      const body = (await res.json().catch(() => ({}))) as { data?: { accessToken?: string } };
      const fresh = body.data?.accessToken;
      if (!res.ok || !fresh) {
        if (res.status === 401 || res.status === 403) endSession();
        return false;
      }
      // A kept token is replaced; a cookie-only sign-in stays cookie-only (the server set the new cookie).
      if (storedToken()) rememberToken(fresh);
      else setCookieSession(userIdOf(fresh), expiresAt(fresh));
      return true;
    } catch (e) {
      logger.warn('Could not renew sign-in', e);
      return false;
    } finally {
      window.setTimeout(() => { inflight = null; }, 0);
    }
  })();
  return inflight;
}

let nativeFetch: typeof fetch = (...args) => fetch(...args);

function isApiCall(url: string): boolean {
  const origin = apiOrigin();
  return url.startsWith(`${origin}/api/`) && !url.startsWith(`${origin}/api/auth/`);
}

function withFreshBearer(init: RequestInit | undefined): RequestInit | undefined {
  const headers = new Headers(init?.headers);
  if (!headers.get('Authorization')?.startsWith('Bearer ')) return init;
  const token = storedToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  return { ...init, headers };
}

/** Bodies that can be sent twice; a stream can only be read once. */
function canResend(init: RequestInit | undefined): boolean {
  const body = init?.body;
  return body == null || typeof body === 'string' || body instanceof FormData || body instanceof URLSearchParams || body instanceof Blob || body instanceof ArrayBuffer;
}

/** The 401's reason (`code` from the API's protect), read from a copy so the caller still gets the body. */
async function failCode(res: Response): Promise<unknown> {
  try { return ((await res.clone().json()) as { code?: unknown }).code; } catch { return undefined; }
}

/** After a 401: renew when the rules say so and send the request once more; else the 401 as it was. */
async function retryAfter401(send: typeof fetch, input: RequestInfo | URL, init: RequestInit | undefined, res: Response): Promise<Response> {
  if (!canResend(init)) return res;
  const v = view();
  if (!renewAfter401(v, signedIn(v) ? undefined : await failCode(res))) return res;
  if (!(await refreshSession())) return res;
  return send(input, withFreshBearer(init));
}

/**
 * fetch for the sign-in check itself (the user profile): renews a stale sign-in
 * and tries once more, whether or not the keeper below is installed yet.
 */
export async function fetchSignedIn(url: string, init: RequestInit): Promise<Response> {
  const res = await nativeFetch(url, init);
  return res.status === 401 ? retryAfter401(nativeFetch, url, init, res) : res;
}

/** Installs the background renewal and the retry-after-401. Returns the undo. */
export function startSessionKeeper(): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const original = window.fetch.bind(window);
  nativeFetch = original;
  window.fetch = async (input, init) => {
    const res = await original(input, init);
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : null;
    if (res.status !== 401 || !url || !isApiCall(url)) return res;
    return retryAfter401(original, input, init, res);
  };

  let timer = 0;
  const schedule = () => {
    window.clearTimeout(timer);
    const due = renewalDue(expiresAt(storedToken()), cookieExp, EARLY_MS);
    if (due === null) return;
    const wait = due - Date.now();
    if (wait <= 0) { void refreshSession(); return; }
    timer = window.setTimeout(() => void refreshSession(), Math.min(wait, 2 ** 31 - 1));
  };
  const onWake = () => { if (document.visibilityState === 'visible') schedule(); };
  schedule();
  window.addEventListener('auth-token-changed', schedule);
  window.addEventListener(COOKIE_SESSION_EVENT, schedule);
  document.addEventListener('visibilitychange', onWake);
  window.addEventListener('online', schedule);
  return () => {
    window.clearTimeout(timer);
    window.removeEventListener('auth-token-changed', schedule);
    window.removeEventListener(COOKIE_SESSION_EVENT, schedule);
    document.removeEventListener('visibilitychange', onWake);
    window.removeEventListener('online', schedule);
    window.fetch = original;
    nativeFetch = original;
  };
}
