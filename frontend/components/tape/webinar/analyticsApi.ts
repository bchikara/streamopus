import { failureOfResponse } from '@/lib/net/loadError';
import { hostFetch } from './api';

/** A webinar's attendee analytics for its host (backend services/webinarAnalytics.ts, GET .../analytics). */

export interface Actions { chat: number; questions: number; upvotes: number; votes: number; hands: number }
export interface AttendeeRow extends Actions {
  id: string; name: string; email: string; registeredAt: number; liveSec: number; replaySec: number;
  joinedAt: number | null; leftAt: number | null; replayFirstAt: number | null; attended: boolean; replay: boolean; score: number;
  /** Registration answers (backend utils/webinarFields.ts). */
  answers?: Array<{ fieldId: string; label: string; value: string }>;
}
export interface Summary {
  registered: number; attended: number; replayViewers: number; reached: number; attendanceRate: number;
  peak: number; peakAt: number | null; avgLiveMinutes: number; showMinutes: number; totals: Actions; avgScore: number;
}
export interface Analytics { summary: Summary; rows: AttendeeRow[]; scoreExplained: string }

export async function loadAnalytics(sessionId: string): Promise<Analytics> {
  const r = await hostFetch(`/api/webinars/session/${sessionId}/analytics`);
  if (!r.ok) throw failureOfResponse(r);
  return ((await r.json()) as { analytics: Analytics }).analytics;
}

export async function downloadAnalyticsCsv(sessionId: string, title: string): Promise<boolean> {
  const r = await hostFetch(`/api/webinars/session/${sessionId}/analytics.csv`);
  if (!r.ok) return false;
  const url = URL.createObjectURL(await r.blob());
  const a = document.createElement('a');
  a.href = url; a.download = `${title.replace(/[^\w -]+/g, '').trim() || 'webinar'} attendees.csv`;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
