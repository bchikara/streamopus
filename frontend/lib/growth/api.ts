import { API_BASE_URL } from '@/lib/api-config';
import { failureOfResponse } from '@/lib/net/loadError';

/**
 * Growth loops and the embeddable player over REST (backend
 * routes/growthRoutes.ts): referrals, the Made with Cue badge, the guest end
 * screen's pre-fill, the first-touch visit, and the embed's host settings and
 * public frame.
 */

export interface Badge { show: boolean; href: string }
export interface ReferralCounts { invited: number; signedUp: number; converted: number }
export interface ReferralsView {
  link: string; counts: ReferralCounts;
  reward: { kind: 'none' | 'credit' | 'minutes'; text: string; granted: number };
  badge: { off: boolean; canHide: boolean; plan: string };
  recent: Array<{ at: string; via: string; status: 'pending' | 'signed-up' | 'converted' | 'refused'; reason?: string }>;
}
export interface GuestPrefill { name: string; email: string | null; ref: string | null }

export type EmbedAccess = 'registration' | 'public';
export interface EmbedSettings { embedId: string; enabled: boolean; access: EmbedAccess; domains: string[]; locked: string | null; url: string }
export type EmbedState = 'upcoming' | 'live' | 'ended' | 'replay' | 'expired' | 'cancelled';
export interface EmbedView {
  title: string; host: string; start: number; end: number; state: EmbedState; accent: string; plays: boolean;
  registerUrl: string | null; audience: { on: boolean; chat: boolean } | null; badge: Badge;
  /** The host's tips page when open (the embed's Tip button). */
  money?: { publicId: string; tips: boolean; members: boolean } | null;
  /** White label of the event's workspace; null = Cue's look. */
  whiteLabel?: { name: string; favicon: string; logo: string } | null;
}

const url = (path: string) => `${API_BASE_URL}${path}`;

function headers(extra: Record<string, string> = {}): Record<string, string> {
  let token: string | null = null;
  try { token = localStorage.getItem('token'); } catch { /* the cookie still signs in */ }
  return { ...extra, ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

const signedIn = (path: string, init: RequestInit = {}) => fetch(url(path), { ...init, credentials: 'include', headers: headers((init.headers as Record<string, string>) ?? {}) });
const jsonBody = (body: unknown): RequestInit => ({ headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

async function read<T>(r: Response, pick: (b: Record<string, unknown>) => T): Promise<T> {
  if (!r.ok) throw failureOfResponse(r);
  return pick((await r.json()) as Record<string, unknown>);
}

const messageOf = async (r: Response, fallback: string): Promise<string> => ((await r.json().catch(() => ({}))) as { message?: string }).message ?? fallback;

/** First touch: tells the API someone arrived with ?ref= (it sets the 30-day cookie). Fire and forget. */
export function noteRefVisit(ref: string | null, via: string | null): void {
  if (!ref || !/^[a-z0-9]{8}$/.test(ref)) return;
  // Once per tab: the landing page and the sign-up page both carry ?ref=, and the second call must not race the first.
  try {
    if (sessionStorage.getItem(`cue.ref.${ref}`)) return;
    sessionStorage.setItem(`cue.ref.${ref}`, '1');
  } catch { /* storage blocked: the API's first-touch cookie still decides */ }
  // keepalive: a click to sign up right away must not cancel it before the cookie is set.
  void signedIn('/api/referrals/visit', { method: 'POST', keepalive: true, ...jsonBody({ ref, via: via ?? 'link' }) }).catch(() => undefined);
}

export const loadReferrals = async (): Promise<ReferralsView> => read(await signedIn('/api/referrals'), (b) => b as unknown as ReferralsView);

export async function setBadgeOff(off: boolean): Promise<true | string> {
  const r = await signedIn('/api/referrals/badge', { method: 'PUT', ...jsonBody({ off }) });
  return r.ok ? true : messageOf(r, 'Could not change it. Try again.');
}

export async function loadGuestPrefill(sessionId: string): Promise<GuestPrefill | null> {
  const r = await signedIn(`/api/referrals/guest-prefill?sessionId=${encodeURIComponent(sessionId)}`);
  if (!r.ok) return null;
  const b = (await r.json()) as GuestPrefill;
  return { name: b.name ?? '', email: b.email ?? null, ref: b.ref ?? null };
}

/** The sign-up form's pre-fill, handed over in this tab only (never in the address bar). */
export const PREFILL_KEY = 'cue.signupPrefill';

export function keepPrefill(p: { name: string; email: string | null }): void {
  try { sessionStorage.setItem(PREFILL_KEY, JSON.stringify({ name: p.name, email: p.email ?? '' })); } catch { /* private window: the form starts empty */ }
}

export function takePrefill(): { name: string; email: string } | null {
  try {
    const raw = sessionStorage.getItem(PREFILL_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(PREFILL_KEY);
    const v = JSON.parse(raw) as { name?: unknown; email?: unknown };
    return { name: typeof v.name === 'string' ? v.name.slice(0, 100) : '', email: typeof v.email === 'string' ? v.email.slice(0, 254) : '' };
  } catch { return null; }
}

export async function loadEmbedSettings(sessionId: string): Promise<{ webinar: boolean; embed: EmbedSettings | null }> {
  return read(await signedIn(`/api/embed/session/${encodeURIComponent(sessionId)}`), (b) => ({ webinar: Boolean(b.webinar), embed: (b.embed as EmbedSettings | null) ?? null }));
}

export async function saveEmbedSettings(sessionId: string, patch: Partial<Pick<EmbedSettings, 'enabled' | 'access' | 'domains'>>): Promise<EmbedSettings | string> {
  const r = await signedIn(`/api/embed/session/${encodeURIComponent(sessionId)}`, { method: 'PUT', ...jsonBody(patch) });
  if (!r.ok) return messageOf(r, 'Could not save. Try again.');
  return ((await r.json()) as { embed: EmbedSettings }).embed;
}

export const loadEmbed = async (embedId: string): Promise<EmbedView> =>
  read(await fetch(url(`/api/embed/${encodeURIComponent(embedId)}`), { cache: 'no-store' }), (b) => b.embed as EmbedView);

export async function makeEmbedViewer(embedId: string, name?: string): Promise<{ token: string; name: string } | string> {
  const r = await fetch(url(`/api/embed/${encodeURIComponent(embedId)}/viewer`), { method: 'POST', ...jsonBody({ name }) });
  if (!r.ok) return messageOf(r, 'Could not start the player. Try again.');
  return (await r.json()) as { token: string; name: string };
}

export async function renameEmbedViewer(embedId: string, token: string, name: string): Promise<string | null> {
  const r = await fetch(url(`/api/embed/${encodeURIComponent(embedId)}/viewer`), { method: 'PUT', ...jsonBody({ token, name }) });
  return r.ok ? ((await r.json()) as { name: string }).name : null;
}
