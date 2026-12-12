import { canonicalTimeZone, wallToUtc, zonedParts } from '../services/social/zonedTime';

/**
 * Guest booking rules (tracker pod-guest-booking), pure so
 * __checks__/guest-booking-rules.check.ts pins them: the host's weekly hours,
 * slot length, buffer, notice and horizon; the open slots they give (in the
 * host's zone, DST-correct through services/social/zonedTime.ts); the
 * guest's form and custom questions; and the release text and signature.
 *
 * Calendly's model: a slot is open when it sits inside the weekly hours,
 * starts after the notice period and before the horizon, and does not touch
 * any of the host's sessions widened by the buffer on both sides.
 */

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export const LIMITS = {
  windows: 28, questions: 8, options: 12, label: 120, option: 80, answer: 1000,
  name: 80, email: 200, bio: 1000, topics: 2000, title: 80, intro: 600,
  releaseName: 80, releaseText: 6000, releaseMin: 40, maxSlots: 4000,
} as const;
export const DURATIONS = [15, 20, 30, 45, 60, 75, 90, 120, 150, 180] as const;
export const DEFAULTS = { durationMin: 60, bufferMin: 15, noticeHours: 24, horizonDays: 60 } as const;

export interface WeeklyWindow { day: number; from: string; to: string }
export type QuestionKind = 'text' | 'long' | 'choice';
export interface Question { id: string; label: string; kind: QuestionKind; options?: string[]; required: boolean }
export interface SlotSettings { timezone: string; durationMin: number; bufferMin: number; noticeHours: number; horizonDays: number; windows: WeeklyWindow[] }
export interface Interval { start: number; end: number }
export interface Answer { id: string; label: string; value: string }
export interface GuestInput { name: string; email: string; bio: string; topics: string }

export type Read<T> = { ok: true; value: T } | { ok: false; message: string };
const bad = <T>(message: string): Read<T> => ({ ok: false, message });
const good = <T>(value: T): Read<T> => ({ ok: true, value });

const HM = /^([01]\d|2[0-3]):([0-5]\d)$|^24:00$/;
export const minutesOf = (hm: string): number => (hm === '24:00' ? 1440 : Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5)));
const hm = (m: number): string => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** A clean single line: control characters gone, spaces folded, trimmed, cut to `max`. */
export function line(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Text with line breaks kept (bio, topics, release), other control characters gone. */
export function block(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  return v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
}

/** Monday-to-Friday 9 to 5, the default every scheduling tool starts from. */
export const defaultWindows = (): WeeklyWindow[] => [1, 2, 3, 4, 5].map((day) => ({ day, from: '09:00', to: '17:00' }));

/** The host's weekly hours: days 0 (Sunday) to 6, "HH:MM" to "HH:MM" (24:00 allowed as an end), overlaps merged. */
export function readWindows(raw: unknown): Read<WeeklyWindow[]> {
  if (!Array.isArray(raw)) return bad('Weekly hours were not understood.');
  if (raw.length > LIMITS.windows) return bad(`Up to ${LIMITS.windows} blocks of hours.`);
  const out: WeeklyWindow[] = [];
  for (const w of raw as Array<Record<string, unknown>>) {
    if (!w || typeof w !== 'object') return bad('Weekly hours were not understood.');
    const { day, from, to } = w;
    if (typeof day !== 'number' || !Number.isInteger(day) || day < 0 || day > 6) return bad('Each block needs a day of the week.');
    if (typeof from !== 'string' || typeof to !== 'string' || !HM.test(from) || !HM.test(to) || from === '24:00') return bad('Times are written like 09:30.');
    if (minutesOf(to) <= minutesOf(from)) return bad('Each block must end after it starts.');
    out.push({ day, from, to });
  }
  return good(mergeWindows(out));
}

function mergeWindows(ws: WeeklyWindow[]): WeeklyWindow[] {
  const sorted = [...ws].sort((a, b) => a.day - b.day || minutesOf(a.from) - minutesOf(b.from));
  const out: WeeklyWindow[] = [];
  for (const w of sorted) {
    const last = out[out.length - 1];
    if (last && last.day === w.day && minutesOf(w.from) <= minutesOf(last.to)) {
      if (minutesOf(w.to) > minutesOf(last.to)) last.to = w.to;
      continue;
    }
    out.push({ ...w });
  }
  return out;
}

const intIn = (v: unknown, min: number, max: number): number | null =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : null;

/** Length, buffer, notice, horizon and zone, each checked; anything missing keeps `current`. */
export function readSlotSettings(raw: Record<string, unknown>, current: SlotSettings): Read<SlotSettings> {
  const next = { ...current };
  if (raw.timezone !== undefined) {
    const tz = canonicalTimeZone(raw.timezone);
    if (!tz) return bad('Pick a time zone from the list.');
    next.timezone = tz;
  }
  if (raw.durationMin !== undefined) {
    if (!(DURATIONS as readonly number[]).includes(raw.durationMin as number)) return bad('Pick a session length from the list.');
    next.durationMin = raw.durationMin as number;
  }
  const nums: Array<['bufferMin' | 'noticeHours' | 'horizonDays', number, number, string]> = [
    ['bufferMin', 0, 120, 'The buffer is 0 to 120 minutes.'], ['noticeHours', 0, 720, 'The notice is 0 to 720 hours (30 days).'], ['horizonDays', 1, 120, 'Guests can book 1 to 120 days ahead.'],
  ];
  for (const [k, min, max, message] of nums) {
    if (raw[k] === undefined) continue;
    const v = intIn(raw[k], min, max);
    if (v === null) return bad(message);
    next[k] = v;
  }
  if (raw.windows !== undefined) {
    const w = readWindows(raw.windows);
    if (!w.ok) return w;
    next.windows = w.value;
  }
  return good(next);
}

/** Custom questions: text, long text or one choice; ids are made here, never trusted from the browser. */
export function readQuestions(raw: unknown, makeId: (i: number) => string): Read<Question[]> {
  if (!Array.isArray(raw)) return bad('Questions were not understood.');
  if (raw.length > LIMITS.questions) return bad(`Up to ${LIMITS.questions} questions.`);
  const out: Question[] = [];
  const used = new Set<string>();
  for (const [i, q] of (raw as Array<Record<string, unknown>>).entries()) {
    if (!q || typeof q !== 'object') return bad('Questions were not understood.');
    const label = line(q.label, LIMITS.label);
    if (!label) return bad('Every question needs words.');
    const kind: QuestionKind = q.kind === 'long' || q.kind === 'choice' ? q.kind : 'text';
    const given = typeof q.id === 'string' && /^q[a-z0-9]{2,16}$/.test(q.id) && !used.has(q.id) ? q.id : makeId(i);
    used.add(given);
    const question: Question = { id: given, label, kind, required: q.required === true };
    if (kind === 'choice') {
      const options = Array.isArray(q.options) ? [...new Set((q.options as unknown[]).map((o) => line(o, LIMITS.option)).filter(Boolean))].slice(0, LIMITS.options) : [];
      if (options.length < 2) return bad(`"${label}" needs at least two choices.`);
      question.options = options;
    }
    out.push(question);
  }
  return good(out);
}

/** The guest's answers, checked against the host's questions (a choice must be one of the host's). */
export function readAnswers(questions: Question[], raw: unknown): Read<Answer[]> {
  const given = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out: Answer[] = [];
  for (const q of questions) {
    const v = given[q.id];
    if (v !== undefined && v !== null && typeof v !== 'string') return bad(`"${q.label}" was not understood.`);
    const value = q.kind === 'long' ? block(v, LIMITS.answer) : line(v, LIMITS.answer);
    if (!value) { if (q.required) return bad(`Please answer "${q.label}".`); continue; }
    if (q.kind === 'choice' && !q.options?.includes(value)) return bad(`Pick one of the choices for "${q.label}".`);
    out.push({ id: q.id, label: q.label, value });
  }
  return good(out);
}

const EMAIL = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/;
export const isEmail = (v: string): boolean => v.length <= LIMITS.email && EMAIL.test(v);

/** Name and email required; bio and topics optional. */
export function readGuest(raw: Record<string, unknown>): Read<GuestInput> {
  const name = line(raw.name, LIMITS.name);
  const email = line(raw.email, LIMITS.email).toLowerCase();
  if (name.length < 2) return bad('Add your name.');
  if (!isEmail(email)) return bad('Add an email address we can send the booking to.');
  return good({ name, email, bio: block(raw.bio, LIMITS.bio), topics: block(raw.topics, LIMITS.topics) });
}

/** The release text the host wrote: plain text, long enough to be a release, short enough to print on one page. */
export function readReleaseText(raw: unknown): Read<string> {
  const text = block(raw, LIMITS.releaseText + 1);
  if (text.length < LIMITS.releaseMin) return bad(`A release is at least ${LIMITS.releaseMin} characters.`);
  if (text.length > LIMITS.releaseText) return bad(`A release is at most ${LIMITS.releaseText} characters (one printed page).`);
  return good(text);
}

/** A signature: the agreement ticked and a typed full name (two or more letters). */
export function readSignature(raw: Record<string, unknown>): Read<string> {
  if (raw.agree !== true) return bad('Tick the box to agree to the release.');
  const name = line(raw.signedName, LIMITS.releaseName);
  if (name.replace(/[^\p{L}]/gu, '').length < 2) return bad('Type your full name to sign.');
  return good(name);
}

/** Two intervals touch when they overlap once `buffer` minutes are added around the busy one. */
export function clashes(start: number, end: number, bufferMin: number, busy: readonly Interval[]): boolean {
  const pad = bufferMin * MIN;
  return busy.some((b) => start < b.end + pad && end > b.start - pad);
}

type DayRef = { year: number; month: number; day: number; weekday: number };

function daysFrom(now: number, tz: string, count: number): DayRef[] {
  const t = zonedParts(now, tz);
  const out: DayRef[] = [];
  for (let i = 0; i < count; i++) {
    const d = new Date(Date.UTC(t.year, t.month - 1, t.day + i));
    out.push({ year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), weekday: d.getUTCDay() });
  }
  return out;
}

type Wall = { year: number; month: number; day: number; hour: number; minute: number };
const wallMs = (w: Wall): number => Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute);

/**
 * The instant of a wall time, or null when the zone skips it (spring
 * forward). wallToUtc lands an hour late for the first hour after the jump
 * (03:00 on the spring-forward night reads back as 04:00), so the answer is
 * corrected by what it reads back as, twice at most, then checked.
 */
function exactInstant(wall: Wall, tz: string): number | null {
  let at = wallToUtc(wall, tz);
  for (let k = 0; k < 2; k++) {
    const diff = wallMs(zonedParts(at, tz)) - wallMs(wall);
    if (!diff) return at;
    at -= diff;
  }
  return wallMs(zonedParts(at, tz)) === wallMs(wall) ? at : null;
}

/** The starts inside one window on one day; a wall time skipped by a DST jump is left out. */
function windowStarts(d: DayRef, w: WeeklyWindow, s: SlotSettings): number[] {
  const out: number[] = [];
  for (let m = minutesOf(w.from); m + s.durationMin <= minutesOf(w.to); m += s.durationMin) {
    const at = exactInstant({ year: d.year, month: d.month, day: d.day, hour: Math.floor(m / 60), minute: m % 60 }, s.timezone);
    if (at !== null) out.push(at);
  }
  return out;
}

/**
 * Every open start (UTC ms), soonest first: inside the weekly hours in the
 * host's zone, after the notice, within the horizon, clear of busy times.
 */
export function openSlots(s: SlotSettings, now: number, busy: readonly Interval[]): number[] {
  const earliest = now + s.noticeHours * HOUR;
  const latest = now + s.horizonDays * DAY;
  const len = s.durationMin * MIN;
  const seen = new Set<number>();
  for (const d of daysFrom(now - DAY, s.timezone, s.horizonDays + 3)) {
    for (const w of s.windows) {
      if (w.day !== d.weekday) continue;
      for (const at of windowStarts(d, w, s)) {
        if (at < earliest || at > latest || clashes(at, at + len, s.bufferMin, busy)) continue;
        seen.add(at);
      }
    }
    if (seen.size >= LIMITS.maxSlots) break;
  }
  return [...seen].sort((a, b) => a - b).slice(0, LIMITS.maxSlots);
}

/** Is this exact start one of the open slots? (Checked again inside the host's lock when booking.) */
export const isOpenSlot = (s: SlotSettings, start: number, now: number, busy: readonly Interval[]): boolean =>
  Number.isFinite(start) && openSlots(s, now, busy).includes(start);

/** A booked start as a Session's day and wall times in the host's zone (services/inviteEmail.ts bookingSlot reads them back). */
export function sessionTimes(start: number, durationMin: number, tz: string): { date: Date; startTime: string; endTime: string } {
  const a = zonedParts(start, tz);
  const b = zonedParts(start + durationMin * MIN, tz);
  return { date: new Date(Date.UTC(a.year, a.month - 1, a.day)), startTime: hm(a.hour * 60 + a.minute), endTime: hm(b.hour * 60 + b.minute) };
}

/** Reschedule and cancel stop once the session has started (the host can still change it). */
export const changeable = (slotStart: number, now: number): boolean => slotStart > now;

/** Which reminder is due: the hour one inside 65 minutes, the day one from 24 h down to 2 h before. */
export function reminderDue(slotStart: number, now: number): 'day' | 'hour' | null {
  const left = slotStart - now;
  if (left <= 0) return null;
  if (left <= 65 * MIN) return 'hour';
  if (left <= 24 * HOUR && left > 2 * HOUR) return 'day';
  return null;
}

export type ReleaseStatus = 'none' | 'unsigned' | 'signed' | 'signed-older' | 'signed-unverified';

/**
 * A signature made on the public booking form proves nothing about who owns
 * the email: it counts only once the guest, on their emailed link, says
 * "Yes, this is my signature" (`signatureConfirmedAt`; security review
 * 2026-12-11). One made with the link (booking page link, green room through
 * the emailed join link) is verified by the link itself.
 */
export const signatureVerified = (via: string, signatureConfirmedAt: Date | null | undefined): boolean => via !== 'booking' || Boolean(signatureConfirmedAt);

/** What the host sees per guest: no release asked, not yet signed, signed (email not verified yet), signed, or signed an earlier version. */
export function releaseStatus(o: { formId?: string | null; currentVersion?: number | null; signedVersion?: number | null; verified?: boolean }): ReleaseStatus {
  if (o.signedVersion && o.verified === false) return 'signed-unverified';
  if (o.signedVersion) return o.currentVersion && o.signedVersion < o.currentVersion ? 'signed-older' : 'signed';
  return o.formId ? 'unsigned' : 'none';
}

/** The take-start warning text (one calm line; recording is never blocked). */
export function unsignedMessage(names: string[]): string {
  if (!names.length) return '';
  const who = names.length === 1 ? names[0] : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `${who} ${names.length === 1 ? 'has' : 'have'} not signed your guest release yet. Recording anyway.`;
}
