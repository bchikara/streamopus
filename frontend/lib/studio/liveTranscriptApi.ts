import { api } from '@/lib/api';
import { call } from '@/lib/meeting/api';
import type { LiveLine, LiveState } from './liveTranscriptView';

/** REST for the studio's live transcript (backend routes/sessionRoutes.ts, controllers/liveTranscriptController.ts). */

export interface LiveTranscriptRead {
  on: boolean;
  /** Crew only from here on. */
  state?: LiveState;
  takeId?: string | null;
  lines?: LiveLine[];
  highlights?: Record<string, string>;
}

const base = (sessionId: string) => `/api/sessions/${encodeURIComponent(sessionId)}/live-transcript`;

export async function readLiveTranscript(sessionId: string): Promise<LiveTranscriptRead | null> {
  const r = (await api.get(base(sessionId))) as { success?: boolean } & Partial<LiveTranscriptRead>;
  if (!r.success) return null;
  return { on: Boolean(r.on), state: r.state, takeId: r.takeId ?? null, lines: Array.isArray(r.lines) ? r.lines : [], highlights: r.highlights ?? {} };
}

export async function setLiveTranscript(sessionId: string, on: boolean): Promise<{ ok: boolean; message?: string }> {
  const r = (await api.put(base(sessionId), { on })) as { success?: boolean; message?: string };
  return { ok: Boolean(r.success), message: r.message };
}

export async function highlightLine(sessionId: string, lineId: string, on: boolean): Promise<{ ok: boolean; message?: string }> {
  const path = `${base(sessionId)}/lines/${encodeURIComponent(lineId)}/highlight`;
  const r = (on ? await api.post(path) : await api.delete(path)) as { success?: boolean; message?: string };
  return { ok: Boolean(r.success), message: r.message };
}

/** One window of this browser's own mic. The blob is not kept after this call. */
export async function sendLiveChunk(sessionId: string, audio: Blob, query: string) {
  return call<{ code?: string }>(`${base(sessionId)}/chunks?${query}`, {
    method: 'POST', headers: { 'Content-Type': audio.type || 'audio/webm' }, body: audio,
  });
}
