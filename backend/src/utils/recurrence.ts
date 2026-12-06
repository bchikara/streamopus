/**
 * Repeating bookings (recurring sessions): which calendar days a series
 * falls on, the RFC 5545 RRULE for its calendar file, and the words shown to
 * people. The three choices are the ones Zoom and Google Calendar lead with
 * for a weekly show: every week, every 2 weeks, and monthly on the same
 * weekday ("the second Tuesday"; a date in the month's last week means the
 * last one, as Google offers). A series always ends: on a day or after a
 * number of times. Days are wall-calendar days ('YYYY-MM-DD') in the
 * series' time zone, so DST never moves a show: the instant is worked out
 * per day by utils/zonedTime (services/social/zonedTime.ts). Pure.
 */

export type RepeatFreq = 'weekly' | 'biweekly' | 'monthly';
export const REPEAT_FREQS: readonly RepeatFreq[] = ['weekly', 'biweekly', 'monthly'];

export interface RepeatRule {
  freq: RepeatFreq;
  /** The first day, 'YYYY-MM-DD'. */
  startDate: string;
  /** Last possible day, inclusive. Exactly one of until / count. */
  until?: string;
  count?: number;
}

/** At most a year of weekly shows; a longer run is a new series. */
export const MAX_COUNT = 52;
/** How far the end day may be from the first, in days (two years). */
export const MAX_SPAN_DAYS = 731;

const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ORDINALS = ['', 'first', 'second', 'third', 'fourth'];

export function isYmd(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  const m = YMD.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

const toUtc = (ymd: string): number => { const [y, m, d] = ymd.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const fromUtc = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

export const addDays = (ymd: string, days: number): string => fromUtc(toUtc(ymd) + days * DAY_MS);
export const weekdayOf = (ymd: string): number => new Date(toUtc(ymd)).getUTCDay();
export const daysBetween = (a: string, b: string): number => Math.round((toUtc(b) - toUtc(a)) / DAY_MS);

/** Which weekday of its month a day is: 1..4, or -1 for a day in the month's last 7 days that would be the 5th. */
export function weekOfMonth(ymd: string): number {
  const day = Number(ymd.slice(8, 10));
  const n = Math.ceil(day / 7);
  return n >= 5 ? -1 : n;
}

/** The n-th (1..4, or -1 = last) given weekday of a month (month 1..12). */
export function nthWeekday(year: number, month: number, weekday: number, n: number): string {
  if (n === -1) {
    const last = Date.UTC(year, month, 0);
    const back = (new Date(last).getUTCDay() - weekday + 7) % 7;
    return fromUtc(last - back * DAY_MS);
  }
  const first = Date.UTC(year, month - 1, 1);
  const ahead = (weekday - new Date(first).getUTCDay() + 7) % 7;
  return fromUtc(first + (ahead + (n - 1) * 7) * DAY_MS);
}

/** The day of occurrence `index` (0 = the first), ignoring the end. */
export function nthDate(rule: Pick<RepeatRule, 'freq' | 'startDate'>, index: number): string {
  if (rule.freq === 'weekly') return addDays(rule.startDate, 7 * index);
  if (rule.freq === 'biweekly') return addDays(rule.startDate, 14 * index);
  const [y, m] = rule.startDate.split('-').map(Number);
  const months = m - 1 + index;
  return nthWeekday(y + Math.floor(months / 12), (months % 12) + 1, weekdayOf(rule.startDate), weekOfMonth(rule.startDate));
}

/** The day of occurrence `index`, or null once the series is over. */
export function occurrenceDate(rule: RepeatRule, index: number): string | null {
  if (!Number.isInteger(index) || index < 0) return null;
  if (rule.count !== undefined && index >= rule.count) return null;
  const day = nthDate(rule, index);
  if (rule.until !== undefined && day > rule.until) return null;
  return day;
}

/** Every day of the series (bounded by MAX_COUNT and the span limit). */
export function allDates(rule: RepeatRule): string[] {
  const out: string[] = [];
  for (let i = 0; i < MAX_COUNT * 2 + 2; i++) {
    const d = occurrenceDate(rule, i);
    if (!d) break;
    out.push(d);
  }
  return out;
}

/** The index of a day in the series, or -1 when the series does not fall on it. */
export function indexOfDate(rule: RepeatRule, day: string): number {
  return allDates(rule).indexOf(day);
}

export type ReadRepeat = { ok: true; rule: RepeatRule } | { ok: false; error: string };

/** A repeat choice from a request: the frequency, the first day, and one end (a day or a count). */
export function readRepeat(raw: unknown, startDate: unknown): ReadRepeat {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'Choose how often it repeats.' };
  const v = raw as Record<string, unknown>;
  if (typeof v.freq !== 'string' || !(REPEAT_FREQS as readonly string[]).includes(v.freq)) return { ok: false, error: 'Repeat weekly, every 2 weeks or monthly.' };
  if (!isYmd(startDate)) return { ok: false, error: 'Pick the first day.' };
  const hasUntil = v.until !== undefined && v.until !== null && v.until !== '';
  const hasCount = v.count !== undefined && v.count !== null && v.count !== '';
  if (hasUntil === hasCount) return { ok: false, error: 'Choose when it ends: on a day or after a number of times.' };
  const rule: RepeatRule = { freq: v.freq as RepeatFreq, startDate };
  if (hasCount) {
    const n = Number(v.count);
    if (!Number.isInteger(n) || n < 2 || n > MAX_COUNT) return { ok: false, error: `It can repeat 2 to ${MAX_COUNT} times.` };
    rule.count = n;
    if (daysBetween(startDate, nthDate(rule, n - 1)) > MAX_SPAN_DAYS) return { ok: false, error: 'A series can run for up to two years.' };
  } else {
    if (!isYmd(v.until)) return { ok: false, error: 'Pick the last day.' };
    if (v.until <= startDate) return { ok: false, error: 'The last day has to be after the first.' };
    if (daysBetween(startDate, v.until) > MAX_SPAN_DAYS) return { ok: false, error: 'A series can run for up to two years.' };
    rule.until = v.until;
    const n = allDates(rule).length;
    if (n < 2) return { ok: false, error: 'With that last day it would happen only once.' };
    if (n > MAX_COUNT) return { ok: false, error: `It can repeat up to ${MAX_COUNT} times. Pick an earlier last day.` };
  }
  return { ok: true, rule };
}

/** The same series from occurrence `index` on (the "this and following" split). */
export function ruleFrom(rule: RepeatRule, index: number, freq: RepeatFreq = rule.freq, startDate = nthDate(rule, index)): RepeatRule {
  const next: RepeatRule = { freq, startDate };
  if (rule.count !== undefined) next.count = Math.max(1, rule.count - index);
  else next.until = rule.until;
  return next;
}

/** The series cut short to end before occurrence `index`. */
export function ruleBefore(rule: RepeatRule, index: number): RepeatRule {
  return { freq: rule.freq, startDate: rule.startDate, ...(rule.count !== undefined ? { count: Math.max(1, index) } : { until: addDays(nthDate(rule, index), -1) }) };
}

/**
 * The RRULE value (RFC 5545 3.3.10). `untilStamp` is the last occurrence's
 * start in UTC ("20270302T150000Z"): with a zoned DTSTART, UNTIL must be UTC.
 */
export function rruleOf(rule: RepeatRule, untilStamp?: string): string {
  const day = weekdayOf(rule.startDate);
  const parts = rule.freq === 'monthly'
    ? ['FREQ=MONTHLY', `BYDAY=${weekOfMonth(rule.startDate)}${WEEKDAYS[day]}`]
    : ['FREQ=WEEKLY', `INTERVAL=${rule.freq === 'biweekly' ? 2 : 1}`, `BYDAY=${WEEKDAYS[day]}`];
  if (rule.count !== undefined) parts.push(`COUNT=${rule.count}`);
  else if (untilStamp) parts.push(`UNTIL=${untilStamp}`);
  return parts.join(';');
}

const shortDay = (ymd: string): string => new Date(toUtc(ymd)).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });

/** "Weekly on Tuesday", "Every 2 weeks on Tuesday", "Monthly on the last Friday". */
export function repeatLabel(rule: Pick<RepeatRule, 'freq' | 'startDate'>): string {
  const name = DAY_NAMES[weekdayOf(rule.startDate)];
  if (rule.freq === 'weekly') return `Weekly on ${name}`;
  if (rule.freq === 'biweekly') return `Every 2 weeks on ${name}`;
  const n = weekOfMonth(rule.startDate);
  return `Monthly on the ${n === -1 ? 'last' : ORDINALS[n]} ${name}`;
}

/** "Weekly on Tuesday, 10 times" or "Weekly on Tuesday, until Mar 2, 2027". */
export function seriesLabel(rule: RepeatRule): string {
  const end = rule.count !== undefined ? `${rule.count} times` : `until ${shortDay(rule.until ?? rule.startDate)}`;
  return `${repeatLabel(rule)}, ${end}`;
}
