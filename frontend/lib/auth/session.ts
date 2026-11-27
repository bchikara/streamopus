import { apiOrigin } from '@/lib/api-config';
import { logger } from '@/lib/logger';
import { rememberToken } from './rememberToken';

/**
 * Keeps a sign-in alive. The access token lasts 15 minutes; the server's
 * refresh cookie (HTTP-only, single use, replaced on every renewal) trades
 * for a new one. This renews shortly before expiry while the tab is open,
 * again when the tab comes back after sleep, and once after any 401 from
 * the API, then retries that request. Renewals are shared, so many failing
 * calls cost one refresh.
 *
 * When the server refuses the refresh (the sign-in really ended: expired,
 * signed out elsewhere, password changed), the person is signed out at once
 * and sent to sign in, instead of every page failing with "didn't load".
 * A network failure is not an ended sign-in: nothing happens then.
 */

const EARLY_MS = 2 * 60 * 1000;
let inflight: Promise<boolean> | null = null;
let ending = false;

/** Pages where being signed out must not send anyone away (guests joining, signing in). */
const STAY_ON = /^\/(signin|signup|join|forgot-password|reset-password|verify|verify-email|email-change)(\/|$)/;

/** The server said the sign-in is over: clear it here and go to sign in, once. */
function endSession(): void {
  if (ending || typeof window === 'undefined' || !storedToken()) return;
  ending = true;
  // Read by the sign-in page, whichever redirect gets there first.
  try { sessionStorage.setItem('cue:signed-out', 'expired'); } catch { /* private mode */ }
  localStorage.removeItem('token');
  window.dispatchEvent(new Event('auth-token-changed'));
  // The server clears its sign-in cookies first: with a stale access cookie left
  // behind, the sign-in page would bounce straight back here. Capped at 3 s.
  const cleared = nativeFetch(`${apiOrigin()}/api/auth/logout`, { method: 'POST', credentials: 'include' }).catch(() => undefined);
  const capped = new Promise((resolve) => { window.setTimeout(resolve, 3000); });
  void Promise.race([cleared, capped]).then(() => {
    if (STAY_ON.test(window.location.pathname)) { ending = false; return; }
    window.location.replace('/signin?expired=true');
  });
}

function expiresAt(token: string | null): number | null {
  if (!token) return null;
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as { exp?: unknown };
    return typeof payload.exp === 'number' ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

const storedToken = () => (typeof window === 'undefined' ? null : localStorage.getItem('token'));

/** Trades the refresh cookie for a new access token. False when the sign-in has ended. */
export function refreshSession(): Promise<boolean> {
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const res = await nativeFetch(`${apiOrigin()}/api/auth/refresh`, { method: 'POST', credentials: 'include' });
      const body = (await res.json().catch(() => ({}))) as { data?: { accessToken?: string } };
      if (!res.ok || !body.data?.accessToken) {
        if (res.status === 401 || res.status === 403) endSession();
        return false;
      }
      rememberToken(body.data.accessToken);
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

/** Installs the background renewal and the retry-after-401. Returns the undo. */
export function startSessionKeeper(): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const original = window.fetch.bind(window);
  nativeFetch = original;
  window.fetch = async (input, init) => {
    const res = await original(input, init);
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : null;
    if (res.status !== 401 || !url || !isApiCall(url) || !storedToken() || !canResend(init)) return res;
    if (!(await refreshSession())) return res;
    return original(input, withFreshBearer(init));
  };

  let timer = 0;
  const schedule = () => {
    window.clearTimeout(timer);
    const exp = expiresAt(storedToken());
    if (exp === null) return;
    const wait = exp - Date.now() - EARLY_MS;
    if (wait <= 0) { void refreshSession(); return; }
    timer = window.setTimeout(() => void refreshSession(), Math.min(wait, 2 ** 31 - 1));
  };
  const onWake = () => { if (document.visibilityState === 'visible') schedule(); };
  schedule();
  window.addEventListener('auth-token-changed', schedule);
  document.addEventListener('visibilitychange', onWake);
  window.addEventListener('online', schedule);
  return () => {
    window.clearTimeout(timer);
    window.removeEventListener('auth-token-changed', schedule);
    document.removeEventListener('visibilitychange', onWake);
    window.removeEventListener('online', schedule);
    window.fetch = original;
    nativeFetch = original;
  };
}
