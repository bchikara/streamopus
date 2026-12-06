import { zoneOffsetMs, zonedParts } from '../services/social/zonedTime';

/**
 * The VTIMEZONE block a calendar file needs for a zoned DTSTART (RFC 5545
 * 3.6.5), so a weekly 10:00 show stays at 10:00 local across DST instead of
 * drifting an hour as a UTC start with an RRULE would. Built from the zone's
 * real offsets (Intl), not a bundled table: one opening observance at the
 * offset in effect at `from`, then one observance per offset change up to
 * `to`, each with its own DTSTART (no RRULE), which every calendar reads.
 * Pure.
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export interface OffsetChange { at: number; from: number; to: number }

/** The instant within (lo, hi] where the offset changes, to the minute. */
function edge(lo: number, hi: number, tz: string): number {
  const before = zoneOffsetMs(lo, tz);
  let a = lo; let b = hi;
  while (b - a > 60_000) {
    const mid = Math.floor((a + b) / 2 / 60_000) * 60_000;
    if (mid <= a) break;
    if (zoneOffsetMs(mid, tz) === before) a = mid; else b = mid;
  }
  return b;
}

/** Every offset change in [from, to], scanned a day at a time (DST rules never change twice in a day). */
export function offsetChanges(tz: string, from: number, to: number): OffsetChange[] {
  const out: OffsetChange[] = [];
  let t = from;
  let off = zoneOffsetMs(t, tz);
  while (t < to) {
    const next = Math.min(t + DAY, to);
    const o = zoneOffsetMs(next, tz);
    if (o !== off) {
      const at = edge(t, next, tz);
      out.push({ at, from: off, to: o });
      off = o;
    }
    t = next;
  }
  return out;
}

/** "+0530", "-0500". */
export function offsetText(ms: number): string {
  const sign = ms < 0 ? '-' : '+';
  const m = Math.round(Math.abs(ms) / 60_000);
  return `${sign}${String(Math.floor(m / 60)).padStart(2, '0')}${String(m % 60).padStart(2, '0')}`;
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** Local wall time "20261108T020000" of an instant at a fixed offset. */
function localAt(at: number, offset: number): string {
  const d = new Date(at + offset);
  return `${pad(d.getUTCFullYear(), 4)}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
}

/** "20261208T100000": the wall time of an instant in a zone (a DTSTART;TZID= value). */
export function zonedStamp(at: number, tz: string): string {
  const p = zonedParts(at, tz);
  return `${pad(p.year, 4)}${pad(p.month)}${pad(p.day)}T${pad(p.hour)}${pad(p.minute)}00`;
}

/** The VTIMEZONE lines for `tz` covering [from, to]. */
export function vtimezone(tz: string, from: number, to: number): string[] {
  const start = from - 2 * DAY;
  const first = zoneOffsetMs(start, tz);
  const changes = offsetChanges(tz, start, to + 2 * DAY);
  const lines = ['BEGIN:VTIMEZONE', `TZID:${tz}`,
    'BEGIN:STANDARD', 'DTSTART:19700101T000000', `TZOFFSETFROM:${offsetText(first)}`, `TZOFFSETTO:${offsetText(first)}`, 'END:STANDARD'];
  for (const c of changes) {
    const kind = c.to > c.from ? 'DAYLIGHT' : 'STANDARD';
    lines.push(`BEGIN:${kind}`, `DTSTART:${localAt(c.at, c.from)}`, `TZOFFSETFROM:${offsetText(c.from)}`, `TZOFFSETTO:${offsetText(c.to)}`, `END:${kind}`);
  }
  lines.push('END:VTIMEZONE');
  return lines;
}
