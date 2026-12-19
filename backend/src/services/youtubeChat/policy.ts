import { nextReset, pacificDay, type QuotaStore } from '../social/quota';
import { googleReason } from '../social/youtubeApi';
import { budgetAllows, nextPollMs } from '../alerts/sources/youtubeBudget';
import { alertsOf } from '../alerts/sources/youtubeLiveChat';
import type { ChatKind } from './types';

/**
 * The rules of the shared reader, pure: what a read costs, who pays it,
 * how long to wait, and what a YouTube answer means.
 *
 * Cost: the project's day counter (`youtube:<PT day>`, shared with uploads)
 * is charged once per call, whoever listens. The alerts' own counter
 * (`youtube-alerts:<day>`, cap ALERT_YOUTUBE_DAILY_UNITS) is charged only for
 * the reads the alert source would have made on its own pace, so with the
 * stream chat open the alert cap runs out exactly when it did before, while
 * the project pays one read instead of two. No read ever goes into the last
 * two uploads' worth of the day (the stream chat's reserve), alerts included.
 *
 * Pace: each kind is due at its own time. The stream chat is due every
 * pollingIntervalMillis (never under 3 s); alerts every pollingIntervalMillis
 * but never under ALERT_YOUTUBE_POLL_MS, twice that after ten quiet reads
 * (youtubeBudget.ts nextPollMs). A read goes out when any kind is due; every
 * listener gets the page. So YouTube's interval is always honoured, alone the
 * alert source keeps its slower quiet pace, and the stream chat is never
 * slower than it was alone.
 */

export const YT_READ_UNITS = { broadcasts: 1, list: 5 } as const;
/** How many recent items a stream chat that joins late is shown. */
export const BACKLOG_ITEMS = 20;

export interface Pace {
  chatMinMs: number;
  /** When YouTube gives no pollingIntervalMillis. */
  chatDefaultMs: number;
  chatRetryMs: number;
  chatFindMs: number;
  alertsFloorMs: number;
  alertsFindMs: number;
  /** Longest sleep before the reader looks at who listens again. */
  wantsCheckMs: number;
}

export const defaultPace = (alertsFloorMs: number): Pace => ({
  chatMinMs: 3_000, chatDefaultMs: 6_000, chatRetryMs: 15_000, chatFindMs: 30_000, alertsFloorMs, alertsFindMs: 60_000, wantsCheckMs: 5_000,
});

/** Wait after a read before this kind is due again. */
export function readWaitMs(kind: ChatKind, pim: number | undefined, pace: Pace, quietReads: number): number {
  if (kind === 'alerts') return nextPollMs(pim, pace.alertsFloorMs, quietReads);
  return Math.max(pace.chatMinMs, pim ?? pace.chatDefaultMs);
}

/** Wait after YouTube did not answer (alerts back off 2x, 4x, 8x the floor, at most a minute). */
export function retryWaitMs(kind: ChatKind, tries: number, pace: Pace): number {
  if (kind === 'chat') return pace.chatRetryMs;
  return Math.min(60_000, pace.alertsFloorMs * 2 ** Math.min(Math.max(1, tries), 3));
}

export const findWaitMs = (kind: ChatKind, pace: Pace): number => (kind === 'chat' ? pace.chatFindMs : pace.alertsFindMs);

export type Outcome = 'ok' | 'quota' | 'rate' | 'gone' | 'auth' | 'forbidden' | 'later';

/** What one YouTube answer means for the reader. */
export function classify(status: number, body: unknown): Outcome {
  if (status === 200) return 'ok';
  const { reason } = googleReason(body);
  if (status === 401) return 'auth';
  if (reason === 'quotaExceeded' || reason === 'dailyLimitExceeded') return 'quota';
  if (reason === 'rateLimitExceeded' || reason === 'userRateLimitExceeded') return 'rate';
  if (status === 404 || reason === 'liveChatEnded' || reason === 'liveChatNotFound' || reason === 'liveChatDisabled') return 'gone';
  if (status === 403) return 'forbidden';
  return 'later';
}

export interface ReaderBudget {
  /** The project's day total (uploads, chat, alerts, metrics...). */
  project: QuotaStore;
  /** What the alert source spent today. */
  alerts: QuotaStore;
  projectLimit: number;
  alertsLimit: number;
  /** Units always left for uploads: two uploads' worth. */
  reserve: number;
}

export type Verdict = { ok: true } | { ok: false; resumeAt: number };

/** A few minutes past midnight Pacific, so the day has surely turned on Google's side too. */
export const resumeAfterReset = (now: number): number => nextReset(now).getTime() + 5 * 60_000;

/** May a call costing `cost` go out now for this kind? */
export async function allowed(b: ReaderBudget, kind: ChatKind, cost: number, now: number): Promise<Verdict> {
  const day = pacificDay(now);
  const projectUsed = await b.project.used(day);
  const alertsUsed = kind === 'alerts' ? await b.alerts.used(day) : 0;
  const alertsLimit = kind === 'alerts' ? b.alertsLimit : Number.MAX_SAFE_INTEGER;
  if (budgetAllows({ projectUsed, alertsUsed, projectLimit: b.projectLimit, alertsLimit, reserve: b.reserve, cost })) return { ok: true };
  return { ok: false, resumeAt: resumeAfterReset(now) };
}

/** One call went out: the project once, the alerts' counter when the alerts were due. */
export async function charge(b: ReaderBudget, payers: ChatKind[], cost: number, now: number): Promise<void> {
  const day = pacificDay(now);
  await b.project.add(day, cost);
  if (payers.includes('alerts')) await b.alerts.add(day, cost);
}

/** Alerts in a page newer than `since` (old chat is never replayed as an alert). */
export const alertsIn = alertsOf;

/** The chat ended inside a page (its own event) or the broadcast went offline. */
export function pageEnded(body: Record<string, unknown>, items: unknown[]): boolean {
  if (typeof body.offlineAt === 'string') return true;
  return items.some((i) => (i as { snippet?: { type?: unknown } } | null)?.snippet?.type === 'chatEndedEvent');
}
