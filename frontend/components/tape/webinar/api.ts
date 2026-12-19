import { API_BASE_URL } from '@/lib/api-config';
import { failureOfResponse } from '@/lib/net/loadError';
import type { MusicBed } from '@/lib/webinar/musicBeds';
import type { BrandLook, PageTheme } from '@/lib/webinar/brandTheme';
import type { Badge } from '@/lib/growth/api';
import type { WhiteLabelLook } from '@/lib/whiteLabel/look';

/**
 * Webinar registration, watch and host settings over REST (backend
 * routes/webinarRoutes.ts). Public calls send no sign-in; host calls send the
 * stored token like the rest of the dashboard.
 */

/** Backend utils/webinarFields.ts: short answer, paragraph, dropdown, checkboxes, one yes/no box, consent box, phone. */
export type FieldType = 'text' | 'long' | 'choice' | 'multi' | 'checkbox' | 'consent' | 'phone';
export interface WebinarField { id: string; label: string; type: FieldType; required: boolean; options: string[] }
/** The brand kit as the audience pages draw it (backend services/webinarService.ts brandOf). */
export type PageBrand = BrandLook;
export interface Speaker { name: string; title: string; bio: string; photo: string }
export interface AgendaItem { at: string; title: string; detail: string }
/** Backend utils/webinarPageRules.ts. */
export interface PageDesign {
  theme: PageTheme; cover: { kind: 'none' | 'image' | 'video'; url: string }; speakers: Speaker[]; agenda: AgendaItem[];
  thankYou: { message: string; redirectUrl: string };
}
export const EMPTY_PAGE: PageDesign = { theme: 'light', cover: { kind: 'none', url: '' }, speakers: [], agenda: [], thankYou: { message: '', redirectUrl: '' } };
export interface CalendarLinks { google: string; ics: string }
export type RegistrationState = 'open' | 'closed' | 'full' | 'ended' | 'cancelled';

export interface PublicPage {
  title: string; description: string; host: string; start: number; end: number; timezone: string;
  state: RegistrationState; spotsLeft: number | null; fields: WebinarField[]; brand: PageBrand; consentText: string; calendar: CalendarLinks;
  /** A paid page (backend services/payments/ticketSales.ts); null or absent = free. */
  ticket?: TicketOffer | null;
  /** Cover, speakers, agenda, thank-you and theme; absent from older servers. */
  page?: PageDesign;
  /** The page's random id (the address may be its custom slug). */
  publicId?: string;
  /** White label (backend services/whiteLabel/whiteLabel.ts): the workspace's name and icon in place of Cue's; null = Cue's look. */
  whiteLabel?: WhiteLabelLook | null;
  /** "Made with Cue" at the foot of the page (backend services/growth/profile.ts badgeFor). */
  badge?: Badge;
  /** Members-only show (backend services/money/memberGate.ts): the tiers that open it and where to join, instead of the form. */
  members?: MemberGate | null;
}

export interface MemberGate { tiers: Array<{ id: string; name: string; priceText: string; perks: string }>; joinPublicId: string | null }

export interface TicketOffer { price: number; currency: string; priceText: string; refundLine: string; onSale: boolean; mode: 'live' | 'replay' }
export type RefundPolicy = 'ask' | 'until-start' | 'none';
export interface TicketSettings { enabled: boolean; price: number; currency: string; refundPolicy: RefundPolicy; replaySales: boolean }
export type PaymentStatus = 'pending' | 'paid' | 'expired' | 'failed' | 'refunded' | 'disputed';

export type WatchState = 'upcoming' | 'live' | 'ended' | 'replay' | 'expired' | 'cancelled';
export interface WatchView {
  title: string; description: string; host: string; name: string; start: number; end: number; timezone: string; state: WatchState;
  brand: PageBrand; theme?: PageTheme; live: { embedUrl?: string; linkUrl?: string; platform: string } | null; replay: { expiresAt: number | null } | null;
  unsubscribed: boolean; calendar: CalendarLinks;
  /** Attendance certificates are on: the page sends watch heartbeats. */
  certificates: boolean;
  /** This registrant's certificate code once issued. */
  certificate: string | null;
  /** View-only audience mode: the page plays Cue's own feed with chat, Q&A, polls and raise hand. */
  audience?: { on: boolean; chat: boolean };
  /** The audience chat takes lines now (pre-show in the waiting room, or live). */
  chatOpen?: boolean;
  /** The waiting room (backend utils/waitingRoomRules.ts): opens `opensAt`, pre-show chat, music. */
  waiting?: { opensAt: number; open: boolean; chat: boolean; music: WaitingMusicSetting };
  /** The viewer's own email to draw over the player and replay (the host's watermark setting), else null. */
  watermark?: string | null;
  /** White label: the workspace's name and icon in place of Cue's. */
  whiteLabel?: WhiteLabelLook | null;
  /** "Made with Cue" at the foot of the page. */
  badge?: Badge;
  /** The host's tips and membership page when open (the Tip button). */
  money?: MoneyLink | null;
}

/** Backend services/money/creatorMoney.ts tipLinkFor. */
export interface MoneyLink { publicId: string; tips: boolean; members: boolean }

export interface RecordingPolicy { hostOnly: boolean; guestLocal: boolean; watermark: boolean }

export type WaitingMusicKind = 'none' | 'bed' | 'upload';
export interface WaitingMusicSetting { kind: WaitingMusicKind; bed: MusicBed; volume: number }
export interface WaitingRoomSettings { opensMin: number; chat: boolean; music: WaitingMusicSetting & { soundId: string | null } }

export interface WebinarSettings {
  publicId: string; url: string; open: boolean; state: RegistrationState; capacity: number | null; registered: number;
  fields: WebinarField[]; brandId: string | null; watchUrl: string; reminderOffsets: number[]; liveEmail: boolean;
  replay: { enabled: boolean; exportId: string | null; expiresDays: number | null }; retentionDays: number;
  exportedAt: string | null; purgedAt: string | null;
  audience?: { enabled: boolean; capacity: number; chat: boolean };
  tickets?: TicketSettings;
  /** Members-only (backend utils/payments/memberRules.ts): none listed = any tier. */
  members?: { only: boolean; tierIds: string[] };
  waitingRoom?: WaitingRoomSettings;
  recordingPolicy?: RecordingPolicy;
  slug?: string | null; page?: PageDesign; brand?: PageBrand;
}
export interface Choices { brands: Array<{ id: string; name: string; isDefault?: boolean } & Partial<Omit<BrandLook, 'name'>>>; exports: Array<{ id: string; name: string; at: string | null }> }
export interface RegistrantRow {
  id: string; name: string; email: string; answers: Array<{ fieldId: string; label: string; value: string }>;
  registeredAt: string; unsubscribed: boolean; watched: boolean;
  payment?: { status: PaymentStatus; amount: number; currency: string; mode: string } | null;
}

export const apiUrl = (path: string) => `${API_BASE_URL}${path}`;

/** A brand logo stored as an API path is loaded from the API. */
export const logoUrl = (logo: string) => (logo.startsWith('/api/') ? apiUrl(logo) : logo);

async function json<T>(r: Response, pick: (b: Record<string, unknown>) => T): Promise<T> {
  if (!r.ok) throw failureOfResponse(r);
  return pick((await r.json()) as Record<string, unknown>);
}

export async function loadPublicPage(publicId: string): Promise<PublicPage> {
  const r = await fetch(apiUrl(`/api/webinars/public/${encodeURIComponent(publicId)}`));
  return json(r, (b) => b.page as PublicPage);
}

export async function loadWatch(token: string): Promise<WatchView> {
  const r = await fetch(apiUrl(`/api/webinars/watch/${encodeURIComponent(token)}`), { cache: 'no-store' });
  return json(r, (b) => b.watch as WatchView);
}

/** `checkoutKey`: on a paid page, the key this tab got with its open checkout, so trying again resumes it. */
export interface RegisterBody { name: string; email: string; answers: Record<string, string | boolean | string[]>; consent: boolean; timezone: string; website: string; checkoutKey?: string }
export type RegisterAnswer =
  | { ok: true; kind: 'new' | 'again'; watchUrl?: string }
  | { ok: true; kind: 'checkout'; checkoutUrl: string; checkoutKey: string }
  | { ok: false; message: string; field?: string };

export async function sendRegistration(publicId: string, body: RegisterBody): Promise<RegisterAnswer> {
  const r = await fetch(apiUrl(`/api/webinars/public/${encodeURIComponent(publicId)}/register`), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const b = (await r.json().catch(() => ({}))) as { kind?: 'new' | 'again' | 'checkout'; watchUrl?: string; checkoutUrl?: string; checkoutKey?: string; message?: string; field?: string };
  if (r.ok && b.kind === 'checkout' && b.checkoutUrl) return { ok: true, kind: 'checkout', checkoutUrl: b.checkoutUrl, checkoutKey: b.checkoutKey ?? '' };
  if (r.ok) return { ok: true, kind: b.kind === 'new' ? 'new' : 'again', watchUrl: b.watchUrl };
  return { ok: false, message: b.message ?? (r.status === 429 ? 'Too many tries. Wait a little and try again.' : 'Could not register. Try again.'), field: b.field };
}

export async function setSubscribed(token: string, subscribed: boolean): Promise<boolean> {
  const r = await fetch(apiUrl(`/api/webinars/watch/${encodeURIComponent(token)}/subscription`), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subscribed }),
  });
  return r.ok;
}

function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  let token: string | null = null;
  try { token = localStorage.getItem('token'); } catch { /* the cookie still signs in */ }
  return { ...extra, ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

export async function hostFetch(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(apiUrl(path), { ...init, credentials: 'include', headers: authHeaders((init.headers as Record<string, string>) ?? {}) });
}

export async function loadSettings(sessionId: string): Promise<{ webinar: WebinarSettings | null; choices: Choices }> {
  const r = await hostFetch(`/api/webinars/session/${sessionId}`);
  return json(r, (b) => ({ webinar: (b.webinar as WebinarSettings | null) ?? null, choices: b.choices as Choices }));
}

export async function saveSettings(sessionId: string, patch: Record<string, unknown>): Promise<WebinarSettings | string> {
  const r = await hostFetch(`/api/webinars/session/${sessionId}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
  const b = (await r.json().catch(() => ({}))) as { webinar?: WebinarSettings; message?: string };
  return r.ok && b.webinar ? b.webinar : b.message ?? 'Could not save. Try again.';
}

export async function loadRegistrants(sessionId: string): Promise<{ fields: WebinarField[]; registrants: RegistrantRow[] }> {
  const r = await hostFetch(`/api/webinars/session/${sessionId}/registrants`);
  return json(r, (b) => ({ fields: b.fields as WebinarField[], registrants: b.registrants as RegistrantRow[] }));
}

/** Downloads the CSV through the signed-in fetch (a plain link would not carry the bearer token). */
export async function downloadCsv(sessionId: string, title: string): Promise<boolean> {
  const r = await hostFetch(`/api/webinars/session/${sessionId}/registrants.csv`);
  if (!r.ok) return false;
  const url = URL.createObjectURL(await r.blob());
  const a = document.createElement('a');
  a.href = url; a.download = `${title.replace(/[^\w -]+/g, '').trim() || 'registrants'} registrants.csv`;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

export const visitorZone = (): string => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
};

/** "Tuesday, December 1, 10:00 AM - 11:00 AM GMT+5:30" in the visitor's own zone. */
export function timeRange(start: number, end: number): string {
  const day = new Date(start).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  const t = (ms: number, zone = false) => new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', ...(zone ? { timeZoneName: 'short' } : {}) });
  return `${day}, ${t(start)} - ${t(end, true)}`;
}
