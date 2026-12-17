import { call } from '@/lib/meeting/api';

/** REST for a large meeting's room (backend controllers/meetingRoomController.ts). */

export interface MeetingRoomState {
  sessionId: string;
  locked: boolean;
  waitingRoom: boolean;
  recording: boolean;
  /** Tiles a page on a desktop (backend MEETING_PAGE_SIZE). */
  pageSize: number;
  /** Voices received at once (backend MEETING_TOP_SPEAKERS). */
  topSpeakers: number;
}

export interface Knocker { userId: string; name: string; at: number }

export type KnockStatus = 'admitted' | 'waiting' | 'denied' | 'locked' | 'none';

const send = (method: 'POST' | 'PATCH', body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const base = (id: string) => `/api/sessions/${encodeURIComponent(id)}/meeting-room`;

export const readRoom = (id: string) => call<{ room?: MeetingRoomState; waiting?: Knocker[]; message?: string }>(base(id));
export const changeRoom = (id: string, patch: Partial<Pick<MeetingRoomState, 'locked' | 'waitingRoom'>>) => call<{ room?: MeetingRoomState; message?: string }>(base(id), send('PATCH', patch));
export const admitPeople = (id: string, who: { all: true } | { userIds: string[] }) => call<{ admitted?: string[]; message?: string }>(`${base(id)}/admit`, send('POST', who));
export const denyPerson = (id: string, userId: string) => call<{ message?: string }>(`${base(id)}/deny`, send('POST', { userId }));
export const recordMeeting = (id: string, on: boolean) => call<{ recording?: boolean; message?: string }>(`${base(id)}/record`, send('POST', { on }));
export const knockStatus = (id: string) => call<{ status?: KnockStatus }>(`${base(id)}/knock`);
