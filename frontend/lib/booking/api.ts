import { apiUrl, hostFetch } from '@/components/tape/webinar/api';
import { failureOfResponse } from '@/lib/net/loadError';

/**
 * Guest booking over REST (backend routes/guestBookingRoutes.ts). Public
 * calls (the show's page, the guest's own booking link) send no sign-in,
 * except the green room's, which says which studio guest signed. The host's
 * calls go through hostFetch. The server checks every time, answer and
 * signature; nothing here decides whether a slot is free.
 */

export type QuestionKind = 'text' | 'long' | 'choice';
export interface Question { id: string; label: string; kind: QuestionKind; options?: string[]; required: boolean }
export interface WeeklyWindow { day: number; from: string; to: string }
export interface ReleaseText { name: string; version: number; text: string }
export interface PublicPage {
  slug: string; title: string; intro: string; open: boolean; host: string; show: string; durationMin: number; timezone: string;
  questions: Question[]; release: ReleaseText | null;
}
export interface Signed { signedName: string; signedAt: number; version: number; formName: string; via: string; country: string | null; sha256: string; verified: boolean }
export interface GuestBookingView {
  status: 'booked' | 'cancelled' | 'over'; show: string; host: string; start: number; end: number; hostTimezone: string; canChange: boolean;
  guest: { name: string; email: string; bio: string; topics: string; hasHeadshot: boolean };
  answers: Array<{ id: string; label: string; value: string }>; sessionId: string; joinLink: string | null;
  release: (ReleaseText & { signed: Signed | null }) | null;
}
export interface HostPage {
  id: string; projectId: string; slug: string; title: string; intro: string; open: boolean; timezone: string;
  durationMin: number; bufferMin: number; noticeHours: number; horizonDays: number; windows: WeeklyWindow[]; questions: Question[]; releaseFormId: string | null;
}
export interface ReleaseForm { id: string; name: string; version: number; text: string; versions: Array<{ v: number; at: number }>; archived: boolean }
export type ReleaseStatus = 'none' | 'unsigned' | 'signed' | 'signed-older' | 'signed-unverified';
export interface GuestRow {
  id: string; name: string; email: string; bio: string; topics: string; answers: Array<{ id: string; label: string; value: string }>; hasHeadshot: boolean;
  show: string; start: number; end: number; status: 'booked' | 'cancelled' | 'over'; sessionId: string | null; sessionSlug: string | null;
  takes: Array<{ id: string; name: string }>; release: { status: ReleaseStatus; formName: string | null; signed: Signed | null };
}

export type Answer<T> = { ok: true; value: T } | { ok: false; message: string; code?: string };

const JSON_HEADERS = { 'Content-Type': 'application/json' };

async function answer<T>(r: Response, pick: (b: Record<string, unknown>) => T | undefined, fallback: string): Promise<Answer<T>> {
  const b = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  const v = r.ok ? pick(b) : undefined;
  if (v !== undefined) return { ok: true, value: v };
  const message = typeof b.message === 'string' ? b.message : r.status === 429 ? 'Too many tries. Wait a little and try again.' : fallback;
  return { ok: false, message, ...(typeof b.code === 'string' ? { code: b.code } : {}) };
}

const offline = <T>(): Answer<T> => ({ ok: false, message: 'Could not reach Cue. Check your connection and try again.' });
const enc = encodeURIComponent;

async function get<T>(path: string, pick: (b: Record<string, unknown>) => T): Promise<T> {
  const r = await fetch(apiUrl(path), { cache: 'no-store' });
  if (!r.ok) throw failureOfResponse(r);
  return pick((await r.json()) as Record<string, unknown>);
}

async function send<T>(path: string, method: string, body: unknown, pick: (b: Record<string, unknown>) => T | undefined, fallback: string, signedIn = false): Promise<Answer<T>> {
  const init: RequestInit = { method, headers: JSON_HEADERS, body: JSON.stringify(body) };
  const r = await (signedIn ? hostFetch(path, init) : fetch(apiUrl(path), init)).catch(() => null);
  return r ? answer(r, pick, fallback) : offline<T>();
}

// Public: the show's page.
export const loadPublicPage = (slug: string) => get(`/api/guest-booking/public/${enc(slug)}`, (b) => b.page as PublicPage);
export const loadSlots = (slug: string) => get(`/api/guest-booking/public/${enc(slug)}/slots`, (b) => (Array.isArray(b.slots) ? (b.slots as number[]) : []));

export interface BookRequest {
  start: number; timezone: string; guest: { name: string; email: string; bio: string; topics: string };
  answers: Record<string, string>; signature?: { agree: boolean; signedName: string }; website?: string;
}
/** The manage link is emailed, never answered here; the browser gets a short-lived key for the headshot only. */
export const book = (slug: string, body: BookRequest) =>
  send(`/api/guest-booking/public/${enc(slug)}/book`, 'POST', body, (b) => (typeof b.photoKey === 'string' ? { photoKey: b.photoKey, signed: b.signed === true } : undefined), 'The booking did not go through. Try again.');

// Public: the guest's own booking link.
const m = (token: string, rest = '') => `/api/guest-booking/manage/${enc(token)}${rest}`;
export const loadBooking = (token: string) => get(m(token), (b) => b.booking as GuestBookingView);
export const loadMoveSlots = (token: string) => get(m(token, '/slots'), (b) => (Array.isArray(b.slots) ? (b.slots as number[]) : []));
export const moveBooking = (token: string, start: number) => send(m(token, '/reschedule'), 'POST', { start }, (b) => (typeof b.start === 'number' ? b.start : undefined), 'The new time did not save. Try again.');
export const cancelOwnBooking = (token: string) => send(m(token, '/cancel'), 'POST', {}, (b) => (b.success ? true : undefined), 'The booking was not cancelled. Try again.');
export const signRelease = (token: string, signedName: string, via: 'link' | 'greenroom') =>
  send(m(token, '/sign'), 'POST', { agree: true, signedName, via }, (b) => b.booking as GuestBookingView | undefined, 'Your signature did not save. Try again.', via === 'greenroom');
export const confirmSignature = (token: string) =>
  send(m(token, '/confirm-signature'), 'POST', {}, (b) => b.booking as GuestBookingView | undefined, 'That did not go through. Try again.');
export const markSeen = (token: string, sessionId: string) => send(m(token, '/seen'), 'POST', { sessionId }, (b) => Boolean(b.linked), 'Not linked', true);
export const headshotUrl = (token: string) => apiUrl(m(token, '/headshot'));

async function putPhoto(path: string, file: File): Promise<Answer<true>> {
  const type = ['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ? file.type : 'application/octet-stream';
  const r = await fetch(apiUrl(path), { method: 'PUT', headers: { 'Content-Type': type }, body: file }).catch(() => null);
  if (r?.status === 413) return { ok: false, message: 'Photos can be up to 2 MB.' };
  return r ? answer(r, (b) => (b.success ? true as const : undefined), 'The photo did not upload. Try again.') : offline<true>();
}
export const uploadHeadshot = (token: string, file: File) => putPhoto(m(token, '/headshot'), file);
export const uploadBookingPhoto = (photoKey: string, file: File) => putPhoto(`/api/guest-booking/photo/${enc(photoKey)}`, file);

// The host.
async function hostGet<T>(path: string, pick: (b: Record<string, unknown>) => T): Promise<T> {
  const r = await hostFetch(path);
  if (!r.ok) throw failureOfResponse(r);
  return pick((await r.json()) as Record<string, unknown>);
}
export interface HostPages { pages: HostPage[]; shows: Array<{ id: string; name: string }>; releases: ReleaseForm[] }
export const loadHostPages = () => hostGet('/api/guest-booking/pages', (b) => ({ pages: b.pages, shows: b.shows, releases: b.releases }) as HostPages);
export const createHostPage = (projectId: string) =>
  send('/api/guest-booking/pages', 'POST', { projectId, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }, (b) => b.page as HostPage | undefined, 'The page was not made. Try again.', true);
export const saveHostPage = (id: string, patch: Partial<HostPage>) => send(`/api/guest-booking/pages/${enc(id)}`, 'PUT', patch, (b) => b.page as HostPage | undefined, 'Not saved. Try again.', true);
export const deleteHostPage = (id: string) => send(`/api/guest-booking/pages/${enc(id)}`, 'DELETE', {}, (b) => (b.success ? true : undefined), 'Not deleted. Try again.', true);
export const createRelease = (body: { name?: string; text?: string; fromTemplate?: boolean; show?: string }) =>
  send('/api/guest-booking/releases', 'POST', body, (b) => b.release as ReleaseForm | undefined, 'The release was not made. Try again.', true);
export const saveRelease = (id: string, body: { name?: string; text?: string }) => send(`/api/guest-booking/releases/${enc(id)}`, 'PUT', body, (b) => b.release as ReleaseForm | undefined, 'Not saved. Try again.', true);
export const archiveRelease = (id: string) => send(`/api/guest-booking/releases/${enc(id)}`, 'DELETE', {}, (b) => (b.success ? true : undefined), 'Not archived. Try again.', true);
export const loadGuests = () => hostGet('/api/guest-booking/guests', (b) => ({ upcoming: b.upcoming as GuestRow[], past: b.past as GuestRow[] }));
export const hostCancel = (id: string) => send(`/api/guest-booking/guests/${enc(id)}/cancel`, 'POST', {}, (b) => (b.success ? true : undefined), 'Not cancelled. Try again.', true);
export const guestHeadshotUrl = (id: string) => apiUrl(`/api/guest-booking/guests/${enc(id)}/headshot`);
export const releasePdfUrl = (id: string) => apiUrl(`/api/guest-booking/guests/${enc(id)}/release.pdf`);
