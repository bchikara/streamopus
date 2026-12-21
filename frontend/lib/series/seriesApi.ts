import { API_BASE_URL } from '@/lib/api-config';
import type { RepeatFreq } from './repeat';

/**
 * Calls for repeating bookings (backend /api/series). Each date is an
 * ordinary session; these change the series as a whole.
 */

export interface SeriesView {
  id: string;
  name: string;
  description: string;
  kind: 'show' | 'meeting';
  /** Where each date streams (one of the booker's own setups), or null: picked at Go live. */
  setupId?: string | null;
  timezone: string;
  startTime: string;
  endTime: string;
  rule: { freq: RepeatFreq; startDate: string; until?: string; count?: number };
  status: 'active' | 'cancelled';
  projectId: string;
  label: string;
  fullLabel: string;
  invitees: Array<{ email: string; role: 'guest' | 'audience' | 'producer'; invited: boolean }>;
}

export interface SeriesInput {
  name: string;
  description?: string;
  date: string;
  startTime: string;
  endTime: string;
  timezone: string;
  kind?: 'show' | 'meeting';
  /** Each date's meeting starting state (mtg-plain-call). */
  meetingNotes?: 'off' | 'on';
  /** "Streams to" for every date (shows only): a setup id, or '' for none. Absent = leave as is. */
  setupId?: string;
  invitees: Array<{ email: string; role: 'guest' | 'audience' | 'producer' }>;
  repeat: { freq: RepeatFreq; count?: number; until?: string };
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
  const r = await fetch(`${API_BASE_URL}${path}`, {
    ...init, credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(init?.headers ?? {}) },
  });
  const body = (await r.json().catch(() => ({}))) as { message?: string } & T;
  if (!r.ok) throw new Error(body.message || 'Could not save the series. Check your connection and try again.');
  return body;
}

export async function listSeries(): Promise<SeriesView[]> {
  return (await call<{ series: SeriesView[] }>('/api/series')).series ?? [];
}

/** Books the series in a show; returns the first date's session id. */
export async function createSeries(projectId: string, input: SeriesInput): Promise<{ series: SeriesView; firstId: string | null }> {
  const r = await call<{ series: SeriesView; sessions: Array<{ id?: string; _id?: string }> }>('/api/series', { method: 'POST', body: JSON.stringify({ ...input, projectId }) });
  const first = r.sessions?.[0];
  return { series: r.series, firstId: first ? String(first.id ?? first._id ?? '') || null : null };
}

export async function editFollowing(seriesId: string, fromSessionId: string, changes: Partial<SeriesInput>): Promise<SeriesView> {
  return (await call<{ series: SeriesView }>(`/api/series/${seriesId}/following`, { method: 'PUT', body: JSON.stringify({ ...changes, fromSessionId }) })).series;
}

export async function cancelWholeSeries(seriesId: string): Promise<number> {
  return (await call<{ cancelled: number }>(`/api/series/${seriesId}/cancel`, { method: 'POST' })).cancelled ?? 0;
}

/**
 * A new series link of one kind for every date (backend POST /api/series/:id/link/reset): the old one
 * stops opening any date. With notify, everyone invited in that role gets the event again with the new link.
 */
export async function resetSeriesLink(seriesId: string, which: 'guest' | 'producer', notify = true): Promise<{ link: string; notified: number }> {
  const r = await call<{ link?: string; notified?: number }>(`/api/series/${seriesId}/link/reset`, { method: 'POST', body: JSON.stringify({ which, notify }) });
  return { link: String(r.link ?? ''), notified: Number(r.notified ?? 0) };
}

/** Downloads the series as one repeating calendar event. */
export async function downloadSeriesIcs(seriesId: string, name: string): Promise<void> {
  const token = localStorage.getItem('token');
  const r = await fetch(`${API_BASE_URL}/api/series/${seriesId}/ics`, { credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!r.ok) throw new Error('Could not get the calendar file.');
  const url = URL.createObjectURL(await r.blob());
  const a = document.createElement('a');
  a.href = url; a.download = `${name.replace(/[^\w -]+/g, '').trim() || 'series'}.ics`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
