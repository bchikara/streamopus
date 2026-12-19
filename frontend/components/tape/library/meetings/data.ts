'use client';

import { getData } from '@/lib/net/loadError';
import { useApiData } from '@/lib/net/useApiData';
import type { MeetingLine } from '@/lib/meeting/files';

/** Meetings over REST (backend controllers/meetingController.ts). */

/**
 * `notes` false: a plain call ("Just a call", listed only when recorded; backend services/meetingList.ts).
 * `recordingKey`: the recording's Library page, for those who may open the show.
 */
export interface MeetingRow {
  id: string; name: string; status: 'live' | 'ended'; startedAt: string; endedAt?: string; people: string[]; lines: number; durationSec: number; shared?: boolean;
  notes?: boolean; recorded?: boolean; recordingKey?: string | null;
}
export interface MeetingDetail {
  id: string; name: string; status: 'live' | 'ended'; startedAt: string; endedAt?: string; language?: string;
  /** False for a plain call whose notes were never turned on; absent (older API) reads as on. */
  notesOn?: boolean;
  people: Array<{ userId: string; name: string }>; lines: MeetingLine[];
}
/** Whether the host recorded the meeting (backend services/meetingRecording.ts meetingVideoOf); the Library link only for those who may open the show. */
export type MeetingVideoState = 'none' | 'recording' | 'saving' | 'ready' | 'failed';
export interface MeetingVideo { state: MeetingVideoState; libraryKey: string | null }
export interface MeetingReply { meeting: MeetingDetail; owner: boolean; aiAvailable: boolean; video: MeetingVideo }

const VIDEO_STATES: MeetingVideoState[] = ['none', 'recording', 'saving', 'ready', 'failed'];
export function videoOf(raw: unknown): MeetingVideo {
  const v = (raw ?? {}) as { state?: unknown; libraryKey?: unknown };
  const state = VIDEO_STATES.find((s) => s === v.state) ?? 'none';
  return { state, libraryKey: typeof v.libraryKey === 'string' && /^[0-9a-f]{24}$/i.test(v.libraryKey) ? v.libraryKey : null };
}

export function useMeetings() {
  return useApiData<MeetingRow[]>('meetings', () => getData('/api/meetings', (b) => (Array.isArray(b.meetings) ? (b.meetings as MeetingRow[]) : null)));
}

export function useMeetingDetail(id: string) {
  return useApiData<MeetingReply>(`meeting:${id}`, () => getData(`/api/meetings/${id}`, (b) => (b.meeting
    ? { meeting: b.meeting as MeetingDetail, owner: Boolean(b.owner), aiAvailable: Boolean(b.aiAvailable), video: videoOf(b.video) }
    : null)));
}

export function meetingLength(sec: number): string {
  if (sec <= 0) return '';
  const m = Math.round(sec / 60);
  return m < 60 ? `${Math.max(1, m)} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}
