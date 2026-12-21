import { call } from '@/lib/meeting/api';

/** REST for a session's room: a meeting's, or a studio's waiting room and Ask to join (backend controllers/meetingRoomController.ts). */

export interface MeetingRoomState {
  sessionId: string;
  locked: boolean;
  waitingRoom: boolean;
  /** People with no seat may ask to join from the studio address (unset on older backends = on). */
  askToJoin?: boolean;
  recording: boolean;
  /** Tiles a page on a desktop (backend MEETING_PAGE_SIZE). */
  pageSize: number;
  /** Voices received at once (backend MEETING_TOP_SPEAKERS). */
  topSpeakers: number;
}

/** Someone waiting; `role` is the seat they would take (a co-host only if the server confirms it again at admit). */
export interface Knocker { userId: string; name: string; at: number; role?: 'producer' | 'guest'; /** Asked from the studio address (no join link). */ asked?: boolean }

export type KnockStatus = 'admitted' | 'waiting' | 'denied' | 'locked' | 'none';

const send = (method: 'POST' | 'PATCH', body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const base = (id: string) => `/api/sessions/${encodeURIComponent(id)}/meeting-room`;

/** `present`: people in the room now (the green room starts quiet in a big meeting, lib/meeting/large/joinDefaults.ts). */
export const readRoom = (id: string) => call<{ room?: MeetingRoomState; waiting?: Knocker[]; present?: number; message?: string }>(base(id));
export const changeRoom = (id: string, patch: Partial<Pick<MeetingRoomState, 'locked' | 'waitingRoom' | 'askToJoin'>>) => call<{ room?: MeetingRoomState; message?: string }>(base(id), send('PATCH', patch));
export const admitPeople = (id: string, who: { all: true } | { userIds: string[] }) => call<{ admitted?: string[]; message?: string }>(`${base(id)}/admit`, send('POST', who));
export const denyPerson = (id: string, who: { userId: string } | { all: true }) => call<{ denied?: number; message?: string }>(`${base(id)}/deny`, send('POST', who));
export const recordMeeting = (id: string, on: boolean) => call<{ recording?: boolean; message?: string }>(`${base(id)}/record`, send('POST', { on }));
/** `recording`: while waiting, whether the meeting is being recorded (said before they come in). */
export const knockStatus = (id: string) => call<{ status?: KnockStatus; recording?: boolean }>(`${base(id)}/knock`);
