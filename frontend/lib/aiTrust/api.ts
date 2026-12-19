import { api } from '@/lib/api';
import { failureOf, getData } from '@/lib/net/loadError';

/**
 * AI trust (backend services/aiActivity/, services/voiceClone/): the AI
 * activity log with undo, and voice clones with their consent.
 */

export type ActivityKind = 'clips' | 'posts' | 'replies' | 'edits';
export type UndoAction = 'reject' | 'unschedule' | 'delete' | 'dismiss';

export interface AiEntry {
  id: string; kind: ActivityKind; worker: 'Clipper' | 'Publisher' | 'Engager' | 'Editor'; at: string;
  title: string; detail?: string; state: string; approvedBy?: string;
  link?: { href: string; label: string; external: boolean };
  undo?: { action: UndoAction; target: string; label: string };
  undoNote?: string;
}

export interface AiPage { entries: AiEntry[]; canUndo: boolean; next: string | null }

const pickPage = (b: Record<string, unknown>): AiPage | undefined =>
  Array.isArray(b.entries) ? { entries: b.entries as AiEntry[], canUndo: b.canUndo === true, next: typeof b.next === 'string' ? b.next : null } : undefined;

export function loadAiActivity(kind: ActivityKind | '', before?: string | null): Promise<AiPage> {
  const p = new URLSearchParams();
  if (kind) p.set('kind', kind);
  if (before) p.set('before', before);
  const s = p.toString();
  return getData(`/api/ai-activity${s ? `?${s}` : ''}`, pickPage);
}

/** Undoes one AI action; answers the server's plain line. */
export async function undoAiAction(action: UndoAction, target: string): Promise<string> {
  const r = await api.post<unknown>('/api/ai-activity/undo', { action, target });
  if (r.success === false) throw failureOf(r);
  return String((r as unknown as { message?: string }).message ?? 'Done.');
}

/** "ISO date" in a state line ("Scheduled for 2026-...") shown in the viewer's own time. */
export function readableState(state: string): string {
  return state.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g, (iso) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }));
}

export interface VoiceView {
  id: string; name: string; whose: 'mine' | 'someone'; subjectName?: string; status: 'awaiting-consent' | 'consented';
  recordingId: string; trackId: string; createdAt: string; mine: boolean;
  consent?: { method: 'checkbox' | 'spoken'; signedName: string; at: string; version: string; hasRecording: boolean };
  consentEndsAt?: string;
}

export interface VoiceList { voices: VoiceView[]; canCreate: boolean; statement: string; version: string }

const pickVoices = (b: Record<string, unknown>): VoiceList | undefined =>
  Array.isArray(b.voices) ? { voices: b.voices as VoiceView[], canCreate: b.canCreate === true, statement: String(b.statement ?? ''), version: String(b.version ?? '') } : undefined;

export const loadVoices = (): Promise<VoiceList> => getData('/api/voices/clones', pickVoices);

export interface NewVoice {
  recordingId: string; trackId: string; name: string; whose: 'mine' | 'someone';
  consent?: { agree: boolean; signedName: string }; subjectName?: string;
}

/** For someone else's voice, `asked` names who was asked; the consent link goes only to them, never back here. */
export async function createVoice(input: NewVoice): Promise<{ voice: VoiceView; asked?: string }> {
  const r = await api.post<unknown>('/api/voices/clones', input);
  if (r.success === false) throw failureOf(r);
  return r as unknown as { voice: VoiceView; asked?: string };
}

export async function deleteVoice(id: string): Promise<void> {
  const r = await api.delete<unknown>(`/api/voices/clones/${encodeURIComponent(id)}`);
  if (r.success === false) throw failureOf(r);
}

export interface ConsentAsk { subjectName: string; makerName: string; phrase: string; endsAt: string }

const pickAsk = (b: Record<string, unknown>): ConsentAsk | undefined => (b.ask && typeof b.ask === 'object' ? b.ask as ConsentAsk : undefined);

export const loadConsentAsk = (token: string): Promise<ConsentAsk> => getData(`/api/voice-consent/${encodeURIComponent(token)}`, pickAsk);
