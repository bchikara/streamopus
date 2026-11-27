'use client';

import { getData } from '@/lib/net/loadError';
import { useApiData } from '@/lib/net/useApiData';
import type { MeetingLine } from '@/lib/meeting/files';

/** Meetings over REST (backend controllers/meetingController.ts). */

export interface MeetingRow { id: string; name: string; status: 'live' | 'ended'; startedAt: string; endedAt?: string; people: string[]; lines: number; durationSec: number; shared?: boolean }
export interface MeetingDetail {
  id: string; name: string; status: 'live' | 'ended'; startedAt: string; endedAt?: string; language?: string;
  people: Array<{ userId: string; name: string }>; lines: MeetingLine[];
}
export interface MeetingReply { meeting: MeetingDetail; owner: boolean; aiAvailable: boolean }

export function useMeetings() {
  return useApiData<MeetingRow[]>('meetings', () => getData('/api/meetings', (b) => (Array.isArray(b.meetings) ? (b.meetings as MeetingRow[]) : null)));
}

export function useMeetingDetail(id: string) {
  return useApiData<MeetingReply>(`meeting:${id}`, () => getData(`/api/meetings/${id}`, (b) => (b.meeting
    ? { meeting: b.meeting as MeetingDetail, owner: Boolean(b.owner), aiAvailable: Boolean(b.aiAvailable) }
    : null)));
}

export function meetingLength(sec: number): string {
  if (sec <= 0) return '';
  const m = Math.round(sec / 60);
  return m < 60 ? `${Math.max(1, m)} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}
