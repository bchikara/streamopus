/**
 * The rules behind webinar registration (services/webinar*.ts), kept pure so
 * __checks__/webinar-rules.check.ts can hold them still: the host's custom
 * fields and a visitor's answers, capacity, which reminder is due when, the
 * "We're live" and "Replay is ready" emails, replay access that ends after N
 * days, and how long registrant data is kept (docs/legal/DATA_RETENTION.md).
 *
 * Patterns: Zoom Webinars and Livestorm (custom questions: short text, one
 * choice, a checkbox; each required or not), Luma (capacity with a "full"
 * state, a host-closed state), Livestorm and StreamYard On-Air (reminders a
 * week, a day and an hour before plus a "we're live" email, replay link after).
 */

import { showOver } from './idleClose';

export type FieldType = 'text' | 'choice' | 'checkbox';

export interface WebinarField {
  id: string;
  label: string;
  type: FieldType;
  required: boolean;
  /** Choices for a 'choice' field; empty otherwise. */
  options: string[];
}

export interface FieldAnswer { fieldId: string; label: string; value: string }

export const MAX_FIELDS = 10;
export const MAX_OPTIONS = 12;
export const LABEL_MAX = 120;
export const ANSWER_MAX = 500;
export const NAME_MAX = 100;
export const EMAIL_MAX = 200;

const clean = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');

/** The host's field list as saved; a message for the first thing that is wrong. */
export function sanitizeFields(input: unknown): WebinarField[] | string {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) return 'Fields must be a list.';
  if (input.length > MAX_FIELDS) return `Add up to ${MAX_FIELDS} questions.`;
  const out: WebinarField[] = [];
  const ids = new Set<string>();
  for (const raw of input) {
    const f = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const label = clean(f.label, LABEL_MAX);
    if (!label) return 'Every question needs a label.';
    const type: FieldType = f.type === 'choice' || f.type === 'checkbox' ? f.type : 'text';
    let id = clean(f.id, 40).replace(/[^\w-]/g, '');
    if (!id || ids.has(id)) id = `f${out.length + 1}${ids.has(`f${out.length + 1}`) ? `-${ids.size}` : ''}`;
    ids.add(id);
    const options = type === 'choice' && Array.isArray(f.options)
      ? Array.from(new Set(f.options.map((o) => clean(o, LABEL_MAX)).filter(Boolean))).slice(0, MAX_OPTIONS)
      : [];
    if (type === 'choice' && options.length < 2) return `"${label}" needs at least two choices.`;
    out.push({ id, label, type, required: f.required === true, options });
  }
  return out;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Lower-cased and trimmed, or null when it is not an address. */
export function normalEmail(v: unknown): string | null {
  const e = clean(v, EMAIL_MAX + 1).toLowerCase();
  return e && e.length <= EMAIL_MAX && EMAIL.test(e) ? e : null;
}

export type AnswerResult = { ok: true; answers: FieldAnswer[] } | { ok: false; error: string; fieldId: string };

/** A visitor's answers checked against the host's fields; unknown keys are ignored. */
export function validateAnswers(fields: WebinarField[], input: unknown): AnswerResult {
  const given = (input && typeof input === 'object' && !Array.isArray(input) ? input : {}) as Record<string, unknown>;
  const answers: FieldAnswer[] = [];
  for (const f of fields) {
    const raw = given[f.id];
    if (f.type === 'checkbox') {
      const on = raw === true || raw === 'true' || raw === 'on';
      if (f.required && !on) return { ok: false, error: `Tick "${f.label}" to register.`, fieldId: f.id };
      answers.push({ fieldId: f.id, label: f.label, value: on ? 'Yes' : 'No' });
      continue;
    }
    const value = clean(raw, ANSWER_MAX + 1);
    if (value.length > ANSWER_MAX) return { ok: false, error: `"${f.label}" is too long (up to ${ANSWER_MAX} characters).`, fieldId: f.id };
    if (!value) {
      if (f.required) return { ok: false, error: `"${f.label}" is required.`, fieldId: f.id };
      answers.push({ fieldId: f.id, label: f.label, value: '' });
      continue;
    }
    if (f.type === 'choice' && !f.options.includes(value)) return { ok: false, error: `Pick one of the choices for "${f.label}".`, fieldId: f.id };
    answers.push({ fieldId: f.id, label: f.label, value });
  }
  return { ok: true, answers };
}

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
