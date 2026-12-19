/**
 * The rules behind webinar registration (services/webinar*.ts), kept pure so
 * __checks__/webinar-rules.check.ts can hold them still: the host's custom
 * fields and a visitor's answers, capacity, which reminder is due when, the
 * "We're live" and "Replay is ready" emails, replay access that ends after N
 * days, and how long registrant data is kept (docs/legal/DATA_RETENTION.md).
 *
 * Patterns: Zoom Webinars, Livestorm and HubSpot forms (custom questions,
 * webinarFields.ts), Luma (capacity with a "full"
 * state, a host-closed state), Livestorm and StreamYard On-Air (reminders a
 * week, a day and an hour before plus a "we're live" email, replay link after).
 */

import { showOver } from './idleClose';

// The host's questions and a visitor's answers (types, limits, checks) live in webinarFields.ts.
export * from './webinarFields';
export type RegistrationState = 'open' | 'closed' | 'full' | 'ended' | 'cancelled';

/**
 * Whether a new person can register right now. Capacity null or 0 means no limit.
 * Over is decided by the schedule and whether the show really went on air
 * (utils/idleClose.ts showOver), never by an 'ended' status alone: a host's
 * test visit days before the start must not close registration.
 */
export function registrationState(o: { open: boolean; capacity?: number | null; registered: number; slotStart: number; slotEnd: number; status: string; now: number; wentOnAir: boolean }): RegistrationState {
  if (o.status === 'cancelled') return 'cancelled';
  if (showOver(o)) return 'ended';
  if (!o.open) return 'closed';
  if (o.capacity && o.capacity > 0 && o.registered >= o.capacity) return 'full';
  return 'open';
}

export const sanitizeCapacity = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= 1 ? Math.min(100000, Math.floor(v)) : null;

/* Reminders. Offsets are minutes before the start. */

export const DEFAULT_OFFSETS = [7 * 1440, 1440, 60];
export const MIN_OFFSET = 10;
export const MAX_OFFSET = 30 * 1440;
export const MAX_REMINDERS = 5;

export function sanitizeOffsets(input: unknown): number[] {
  if (!Array.isArray(input)) return [...DEFAULT_OFFSETS];
  const ok = input.filter((v): v is number => typeof v === 'number' && Number.isFinite(v)).map((v) => Math.round(v)).filter((v) => v >= MIN_OFFSET && v <= MAX_OFFSET);
  return Array.from(new Set(ok)).sort((a, b) => b - a).slice(0, MAX_REMINDERS);
}

export const reminderKey = (offset: number): string => `m${offset}`;

/**
 * Which reminders to send at `now`. One is due from its moment until half its
 * lead time is left (a one-week reminder is not sent with two days to go; an
 * hour one not with 20 minutes to go), never after the start, and never twice
 * for the same start: `sent` holds the start each one was sent for, so a moved
 * show gets its reminders again and an unmoved one never does.
 */
export function dueReminders(o: { start: number; now: number; offsets: number[]; sent?: Record<string, number | undefined> | null }): number[] {
  const left = o.start - o.now;
  if (!(left > 0)) return [];
  return o.offsets.filter((off) => {
    const lead = off * 60000;
    return left <= lead && left > lead / 2 && o.sent?.[reminderKey(off)] !== o.start;
  });
}

/** A person who registered after a reminder's moment already had the confirmation; they skip that one. */
export const wantsReminder = (registeredAt: number, start: number, offset: number): boolean => registeredAt < start - offset * 60000;

export function reminderLead(offset: number): string {
  if (offset % (7 * 1440) === 0) { const w = offset / (7 * 1440); return w === 1 ? 'in one week' : `in ${w} weeks`; }
  if (offset % 1440 === 0) { const d = offset / 1440; return d === 1 ? 'tomorrow' : `in ${d} days`; }
  if (offset % 60 === 0) { const h = offset / 60; return h === 1 ? 'in one hour' : `in ${h} hours`; }
  return `in ${offset} minutes`;
}

/** "We're live" goes once per start, only while the show is live and not long after the booked end. */
export const liveEmailDue = (o: { live: boolean; enabled: boolean; sentFor?: number | null; start: number; end: number; now: number }): boolean =>
  o.enabled && o.live && o.sentFor !== o.start && o.now < o.end + 2 * 3600000;

/* Replay. */

export const MAX_REPLAY_DAYS = 365;
export const sanitizeExpiresDays = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= 1 ? Math.min(MAX_REPLAY_DAYS, Math.floor(v)) : null;

/** Replay access counts from when the show ended; no limit when expiresDays is empty. */
export function replayAccess(o: { endedAt: number; expiresDays?: number | null; now: number }): { open: boolean; expiresAt: number | null } {
  if (!o.expiresDays) return { open: true, expiresAt: null };
  const expiresAt = o.endedAt + o.expiresDays * 86400000;
  return { open: o.now < expiresAt, expiresAt };
}

export type WatchState = 'upcoming' | 'live' | 'ended' | 'replay' | 'expired' | 'cancelled';

export function watchState(o: { status: string; live: boolean; slotStart: number; slotEnd: number; now: number; wentOnAir: boolean; replayEnabled: boolean; replayReady: boolean; replayOpen: boolean }): WatchState {
  if (o.status === 'cancelled') return 'cancelled';
  if (o.live) return 'live';
  const over = showOver(o);
  if (!over) return 'upcoming';
  if (!o.replayEnabled || !o.replayReady) return 'ended';
  return o.replayOpen ? 'replay' : 'expired';
}

/* Retention (docs/legal/DATA_RETENTION.md). */

export const DEFAULT_RETENTION_DAYS = 30;
export const MAX_RETENTION_DAYS = 365;
export const sanitizeRetentionDays = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 1 ? Math.min(MAX_RETENTION_DAYS, Math.floor(v)) : DEFAULT_RETENTION_DAYS;

/** When a show's registrants are deleted: N days after it ended, unless the host exported them (then with the show). */
export function registrantsDeleteAt(o: { endedAt: number; retentionDays: number; exported: boolean }): number | null {
  return o.exported ? null : o.endedAt + o.retentionDays * 86400000;
}
