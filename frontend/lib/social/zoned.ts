/**
 * Wall-clock time in a named time zone for the composer and the planner
 * (same logic as backend services/social/zonedTime.ts): a "Pick a time"
 * value is read in the chosen zone, not the browser's, and shown back with
 * the zone's name. Pure, so the check pins DST.
 */

export interface WallTime { year: number; month: number; day: number; hour: number; minute: number }

const cache = new Map<string, Intl.DateTimeFormat>();

function fmt(tz: string): Intl.DateTimeFormat {
  let f = cache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', weekday: 'short' });
    cache.set(tz, f);
  }
  return f;
}

export function isTimeZone(tz: string): boolean {
  if (!tz) return false;
  try { fmt(tz); return true; } catch { return false; }
}

/** The browser's zone ("Europe/Berlin"), UTC when it cannot say. */
export function browserZone(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
}

const WEEKDAY: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function zonedParts(ms: number, tz: string): WallTime & { weekday: number; second: number } {
  const p: Record<string, string> = {};
  for (const x of fmt(tz).formatToParts(new Date(ms))) p[x.type] = x.value;
  return { year: +p.year, month: +p.month, day: +p.day, hour: +p.hour % 24, minute: +p.minute, second: +p.second, weekday: WEEKDAY[p.weekday] ?? 0 };
}

function offsetMs(ms: number, tz: string): number {
  const p = zonedParts(ms, tz);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

const DAY_MS = 86_400_000;

const reads = (ms: number, w: WallTime, tz: string): boolean => {
  const p = zonedParts(ms, tz);
  return p.year === w.year && p.month === w.month && p.day === w.day && p.hour === w.hour && p.minute === w.minute;
};

/**
 * The instant a wall time happens in a zone (a time skipped by DST moves forward
 * by the jump; a doubled one takes the first; every other time maps exactly).
 * Same rule as the backend's: the offsets a day either side are the two
 * candidates, kept only if they read as the wall time.
 */
export function wallToUtc(w: WallTime, tz: string): number {
  const naive = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute);
  const before = naive - offsetMs(naive - DAY_MS, tz);
  const after = naive - offsetMs(naive + DAY_MS, tz);
  const fits = [before, after].filter((t) => reads(t, w, tz));
  return fits.length ? Math.min(...fits) : before;
}

/** A datetime-local value ("2026-12-01T09:30") read in a zone; NaN when it is not a time. */
export function localInputToUtc(value: string, tz: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!m || !isTimeZone(tz)) return Number.NaN;
  return wallToUtc({ year: +m[1], month: +m[2], day: +m[3], hour: +m[4], minute: +m[5] }, tz);
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** The datetime-local value for an instant in a zone. */
export function utcToLocalInput(ms: number, tz: string): string {
  const p = zonedParts(ms, tz);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/** "Tue, Dec 1, 9:00 AM" in a zone. */
export function formatInZone(ms: number, tz: string): string {
  return new Date(ms).toLocaleString('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** The zone's short name at an instant ("EST", "GMT+5:30"). */
export function zoneAbbr(ms: number, tz: string): string {
  const part = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' }).formatToParts(new Date(ms)).find((x) => x.type === 'timeZoneName');
  return part?.value ?? tz;
}

/** The zones the picker offers: the browser's, the given one, then the runtime's list. */
export function zoneChoices(...first: string[]): string[] {
  const all = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : ['UTC'];
  return [...new Set([...first.filter(isTimeZone), ...all])];
}

export const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

/** "9:00 AM" for minutes of the day. */
export function minuteLabel(minute: number): string {
  const h = Math.floor(minute / 60);
  return `${h % 12 === 0 ? 12 : h % 12}:${pad(minute % 60)} ${h < 12 ? 'AM' : 'PM'}`;
}
