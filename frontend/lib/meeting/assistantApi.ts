import { call } from './api';
import type { AiState, AskView, AssistantSettings, AssistantState } from './assistant';

/** REST for the live meeting assistant (backend controllers/meetingAssistantController.ts). */

const base = (sessionId: string) => `/api/meetings/session/${sessionId}/assistant`;
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export interface AskReply { ask?: AskView; ai?: AiState; aiMessage?: string; code?: string; message?: string }

export function fetchAssistant(sessionId: string) {
  return call<Partial<AssistantState> & { message?: string }>(base(sessionId));
}

export function saveAssistant(sessionId: string, settings: Partial<AssistantSettings>) {
  return call<{ settings?: AssistantSettings; message?: string }>(base(sessionId), json('PUT', settings));
}

export function askText(sessionId: string, question: string) {
  return call<AskReply>(`${base(sessionId)}/ask`, json('POST', { question }));
}

/** One short spoken question. The clip is not kept after this call, here or on the server. */
export function askVoice(sessionId: string, clip: Blob) {
  return call<AskReply>(`${base(sessionId)}/voice`, { method: 'POST', headers: { 'Content-Type': clip.type || 'audio/webm' }, body: clip });
}

export function removeAsk(sessionId: string, askId: string) {
  return call<{ message?: string }>(`${base(sessionId)}/asks/${askId}`, { method: 'DELETE' });
}
