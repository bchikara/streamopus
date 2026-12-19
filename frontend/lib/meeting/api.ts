import { API_BASE_URL } from '@/lib/api-config';
import type { MeetingLine } from './files';
import type { LivePolicy } from './policy';

/** REST for meetings (backend routes/meetingRoutes.ts). */

/** `notesOn` false: a plain call (mtg-plain-call), nothing transcribed until the host turns notes on; absent (older backend) = on. */
export interface LiveMeeting { id: string; status: 'live' | 'ended'; startedAt: number; paused: boolean; notesOn?: boolean; optedOut: string[]; unremembered?: string[]; lines: MeetingLine[] }
export type MeetingRole = 'host' | 'producer' | 'guest';

function auth(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  const token = localStorage.getItem('token');
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function call<T>(path: string, init: RequestInit = {}): Promise<{ ok: boolean; status: number; body: T | null }> {
  try {
    const r = await fetch(`${API_BASE_URL}${path}`, { ...init, credentials: 'include', headers: { ...auth(), ...(init.headers as Record<string, string> | undefined) } });
    const body = (await r.json().catch(() => null)) as T | null;
    return { ok: r.ok, status: r.status, body };
  } catch {
    return { ok: false, status: 0, body: null };
  }
}

const json = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export async function fetchLiveMeeting(sessionId: string) {
  return call<{ meeting?: LiveMeeting; role?: MeetingRole; serverNow?: number; policy?: LivePolicy; message?: string }>(`/api/meetings/session/${sessionId}`);
}

export async function sendPause(sessionId: string, paused: boolean) {
  return call<{ meeting?: Omit<LiveMeeting, 'lines'>; message?: string }>(`/api/meetings/session/${sessionId}/pause`, json({ paused }));
}

/** The host or a producer turns notes on in a plain call; never off (that is pause). */
export async function sendNotesOn(sessionId: string) {
  return call<{ meeting?: Omit<LiveMeeting, 'lines'>; message?: string }>(`/api/meetings/session/${sessionId}/notes`, json({ on: true }));
}

export async function sendOptOut(sessionId: string, optOut: boolean) {
  return call<{ meeting?: Omit<LiveMeeting, 'lines'>; message?: string }>(`/api/meetings/session/${sessionId}/opt-out`, json({ optOut }));
}

/** "Don't remember what I say" (remember false), or remember again: the caller's own words in everyone's meeting memory. */
export async function sendRememberMe(sessionId: string, remember: boolean) {
  return call<{ meeting?: Omit<LiveMeeting, 'lines'>; message?: string }>(`/api/meetings/session/${sessionId}/remember-me`, json({ remember }));
}

/** One window of this browser's own mic. The blob is not kept after this call. */
export async function sendChunk(sessionId: string, audio: Blob, query: string) {
  return call<{ code?: string }>(`/api/meetings/session/${sessionId}/chunks?${query}`, {
    method: 'POST', headers: { 'Content-Type': audio.type || 'audio/webm' }, body: audio,
  });
}
