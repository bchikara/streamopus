import { call } from './api';
import type { Brief, MemoryItem } from './memory';

/** REST for meeting memory (backend controllers/meetingMemoryController.ts). Every call is the caller's own memory. */

const send = (method: string, body?: unknown): RequestInit => ({
  method, headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

export interface MemoryReply { enabled: boolean; items: MemoryItem[]; aiAvailable: boolean }
export interface MeetingMemoryState { enabled: boolean; remembered: boolean; count: number; signedIn?: boolean }
export interface SessionMemory { signedIn: boolean; enabled: boolean; remembered: boolean; brief: Brief | null }
type Msg = { message?: string };

export const fetchMemory = () => call<Partial<MemoryReply> & Msg>('/api/meetings/memory');
export const saveMemoryOn = (enabled: boolean) => call<{ enabled?: boolean } & Msg>('/api/meetings/memory/settings', send('PUT', { enabled }));
export const addMemoryNote = (text: string) => call<{ item?: MemoryItem } & Msg>('/api/meetings/memory', send('POST', { text }));
export const editMemory = (id: string, edit: { text?: string; done?: boolean }) => call<{ item?: MemoryItem } & Msg>(`/api/meetings/memory/${id}`, send('PATCH', edit));
export const forgetMemory = (id: string) => call<Msg>(`/api/meetings/memory/${id}`, send('DELETE'));
export const forgetAllMemory = () => call<{ forgotten?: number } & Msg>('/api/meetings/memory/forget-all', send('POST', {}));

export const fetchMeetingMemory = (meetingId: string) => call<Partial<MeetingMemoryState> & Msg>(`/api/meetings/${meetingId}/memory`);
export const saveMeetingMemory = (meetingId: string, remember: boolean) => call<Partial<MeetingMemoryState> & Msg>(`/api/meetings/${meetingId}/memory`, send('PUT', { remember }));

export const fetchSessionMemory = (sessionId: string) => call<Partial<SessionMemory> & Msg>(`/api/meetings/session/${sessionId}/memory`);
export const saveSessionMemory = (sessionId: string, remember: boolean) => call<{ remembered?: boolean } & Msg>(`/api/meetings/session/${sessionId}/memory`, send('PUT', { remember }));
