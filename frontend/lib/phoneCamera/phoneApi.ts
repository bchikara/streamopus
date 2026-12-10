import { apiOrigin } from '@/lib/api-config';

/**
 * The phone's own calls (backend controllers/phoneCameraController.ts). The
 * link is spent once for a device key, kept in this tab only
 * (sessionStorage: a reload carries on, nothing outlives the tab), and every
 * later call carries the key as X-Camera-Key, never a cookie.
 */

export interface PhoneTake { id: string; startedAt: number; pausedAt: number | null; pauses: Array<{ from: number; to: number }>; videoQuality: string }
export interface PhoneState {
  ownerName: string; showName: string; sessionId: string; projectId: string | null; participantId: string; onStage: boolean;
  take: PhoneTake | null; serverNow: number;
}
/** `closed`: turned off, used up or the show ended. `offline`: no answer (keep trying). */
export type StateRead = { kind: 'ok'; state: PhoneState } | { kind: 'closed'; line?: string } | { kind: 'offline' };

const storageKey = (token: string) => `cue-phone-camera:${token}`;

function stored(token: string): string | null {
  try { return sessionStorage.getItem(storageKey(token)); } catch { return null; }
}
function store(token: string, key: string): void {
  try { sessionStorage.setItem(storageKey(token), key); } catch { /* private mode: the key lives in memory only */ }
}
export function forgetKey(token: string): void {
  try { sessionStorage.removeItem(storageKey(token)); } catch { /* nothing kept */ }
}

type KeyAnswer = { key: string } | { closed: string };
/** One claim per link per page: the link is single use, so a second call (React's double effect) must share the first. */
const claims = new Map<string, Promise<KeyAnswer>>();

/** The device key for this link: the one this tab already holds, or the link spent now. */
export function deviceKey(token: string): Promise<KeyAnswer> {
  const kept = stored(token);
  if (kept) return Promise.resolve({ key: kept });
  let p = claims.get(token);
  if (!p) { p = claim(token); claims.set(token, p); void p.finally(() => claims.delete(token)); }
  return p;
}

async function claim(token: string): Promise<KeyAnswer> {
  const r = await fetch(`${apiOrigin()}/api/phone-cameras/claim`, {
    method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }),
  });
  const body = (await r.json().catch(() => ({}))) as { key?: string; message?: string };
  if (!r.ok || !body.key) return { closed: body.message || 'This camera link was already used, has expired or was turned off. Ask for a new code in the studio.' };
  store(token, body.key);
  return { key: body.key };
}

export async function readState(key: string): Promise<StateRead> {
  try {
    const r = await fetch(`${apiOrigin()}/api/phone-cameras/phone/state`, { credentials: 'omit', headers: { 'X-Camera-Key': key } });
    if (r.status === 401) return { kind: 'closed' };
    if (!r.ok) return { kind: 'offline' };
    return { kind: 'ok', state: (await r.json()) as PhoneState };
  } catch {
    return { kind: 'offline' };
  }
}

export async function roomToken(key: string): Promise<{ token: string; wsUrl: string } | 'closed' | null> {
  try {
    const r = await fetch(`${apiOrigin()}/api/phone-cameras/phone/token`, { method: 'POST', credentials: 'omit', headers: { 'X-Camera-Key': key } });
    if (r.status === 401) return 'closed';
    const body = (await r.json().catch(() => ({}))) as { token?: string; wsUrl?: string };
    return r.ok && body.token && body.wsUrl ? { token: body.token, wsUrl: body.wsUrl } : null;
  } catch {
    return null;
  }
}
