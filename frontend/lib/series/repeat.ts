/**
 * The Repeat choice on the booking form (recurring sessions), worded the way
 * Google Calendar and Zoom word it for the day picked: "Weekly on Tuesday",
 * "Every 2 weeks on Tuesday", "Monthly on the second Tuesday" (a day in the
 * month's last week reads "the last Tuesday"). The server
 * (backend utils/recurrence.ts) works out the dates; this only builds the
 * words and the request. Pure, so the check pins it.
 */

export type RepeatFreq = 'weekly' | 'biweekly' | 'monthly';
export type RepeatChoice = 'none' | RepeatFreq;
export type RepeatEnd = { kind: 'count'; count: number } | { kind: 'until'; until: string };

export const DEFAULT_COUNT = 10;
export const MAX_COUNT = 52;

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ORDINALS = ['', 'first', 'second', 'third', 'fourth'];

/** Weekday of a 'YYYY-MM-DD' day, 0 = Sunday (calendar day, no time zone). */
export function weekdayOf(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** 1..4, or -1 for a day in the month's last week that would be the 5th. */
export function weekOfMonth(ymd: string): number {
  const n = Math.ceil(Number(ymd.slice(8, 10)) / 7);
  return n >= 5 ? -1 : n;
}

export function repeatWords(freq: RepeatFreq, ymd: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return freq === 'weekly' ? 'Weekly' : freq === 'biweekly' ? 'Every 2 weeks' : 'Monthly';
  const name = DAY_NAMES[weekdayOf(ymd)];
  if (freq === 'weekly') return `Weekly on ${name}`;
  if (freq === 'biweekly') return `Every 2 weeks on ${name}`;
  const n = weekOfMonth(ymd);
  return `Monthly on the ${n === -1 ? 'last' : ORDINALS[n]} ${name}`;
}

export function repeatOptions(ymd: string): Array<{ value: RepeatChoice; label: string }> {
  return [
    { value: 'none', label: 'Does not repeat' },
    { value: 'weekly', label: repeatWords('weekly', ymd) },
    { value: 'biweekly', label: repeatWords('biweekly', ymd) },
    { value: 'monthly', label: repeatWords('monthly', ymd) },
  ];
}

/** The `repeat` part of the request, or an error line for the form. */
export function repeatBody(freq: RepeatFreq, end: RepeatEnd, firstDay: string): { ok: true; repeat: { freq: RepeatFreq; count?: number; until?: string } } | { ok: false; error: string } {
  if (end.kind === 'count') {
    if (!Number.isInteger(end.count) || end.count < 2 || end.count > MAX_COUNT) return { ok: false, error: `It can repeat 2 to ${MAX_COUNT} times.` };
    return { ok: true, repeat: { freq, count: end.count } };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(end.until)) return { ok: false, error: 'Pick the last day.' };
  if (end.until <= firstDay) return { ok: false, error: 'The last day has to be after the first.' };
  return { ok: true, repeat: { freq, until: end.until } };
}

/** "Weekly on Tuesday, 10 times" / "... until Mar 2". */
export function seriesWords(rule: { freq: RepeatFreq; startDate: string; count?: number; until?: string }): string {
  const base = repeatWords(rule.freq, rule.startDate);
  if (rule.count) return `${base}, ${rule.count} times`;
  if (rule.until) {
    const [y, m, d] = rule.until.split('-').map(Number);
    return `${base}, until ${new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' })}`;
  }
  return base;
}
