/**
 * Wall-clock time in a named time zone (IANA, "America/New_York") without a
 * date library: Intl gives the zone's offset at an instant, and a wall time
 * is turned into an instant by guessing with the offset and correcting once
 * (enough for every real zone, DST included). Pure, so the checks pin it.
 * The same logic lives in frontend/lib/social/zoned.ts for the composer.
 */

export interface WallTime { year: number; month: number; day: number; hour: number; minute: number }

/**
 * Cached by canonical zone name only ("america/new_york" and other spellings
 * are formatted but never cached), and capped, so request input cannot grow it.
 */
const formatters = new Map<string, Intl.DateTimeFormat>();
const MAX_CACHED_ZONES = 600;

function formatter(tz: string): Intl.DateTimeFormat {
  const hit = formatters.get(tz);
  if (hit) return hit;
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', weekday: 'short' });
  if (f.resolvedOptions().timeZone === tz && formatters.size < MAX_CACHED_ZONES) formatters.set(tz, f);
  return f;
}

/** The canonical IANA name for a zone ("america/new_york" -> "America/New_York"), or null when it is not one. */
export function canonicalTimeZone(tz: unknown): string | null {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return null;
  try { return formatter(tz).resolvedOptions().timeZone; } catch { return null; }
}

export function isTimeZone(tz: unknown): tz is string {
  return canonicalTimeZone(tz) !== null;
}

const WEEKDAY: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** The wall time and weekday (0 = Sunday) at an instant in a zone. */
export function zonedParts(ms: number, tz: string): WallTime & { weekday: number; second: number } {
  const parts: Record<string, string> = {};
  for (const p of formatter(tz).formatToParts(new Date(ms))) parts[p.type] = p.value;
  return {
    year: Number(parts.year), month: Number(parts.month), day: Number(parts.day),
    hour: Number(parts.hour) % 24, minute: Number(parts.minute), second: Number(parts.second), weekday: WEEKDAY[parts.weekday] ?? 0,
  };
}

/** The zone's offset from UTC at an instant, in ms (New York in winter: -5 h). */
export function zoneOffsetMs(ms: number, tz: string): number {
  const p = zonedParts(ms, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

const DAY_MS = 86_400_000;

/** True when the instant reads as that wall time in the zone (date, hour and minute). */
const reads = (ms: number, w: WallTime, tz: string): boolean => {
  const p = zonedParts(ms, tz);
  return p.year === w.year && p.month === w.month && p.day === w.day && p.hour === w.hour && p.minute === w.minute;
};

/**
 * The instant a wall time happens in a zone. A time skipped by a DST jump
 * (2:30 on the spring-forward night) moves forward by the jump; a time that
 * happens twice (the fall-back hour) takes the first; every other time maps
 * exactly (03:00-03:59 on the spring-forward day included, fixed 2026-12-11).
 * The zone's offset a day before and a day after are the only two the day can
 * have; each gives a candidate, kept only if it reads as the wall time.
 */
export function wallToUtc(w: WallTime, tz: string): number {
  const naive = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute);
  const before = naive - zoneOffsetMs(naive - DAY_MS, tz);
  const after = naive - zoneOffsetMs(naive + DAY_MS, tz);
  const fits = [before, after].filter((t) => reads(t, w, tz));
  // Both fit: the fall-back hour (the earlier one). None: the skipped hour, read with the offset before the jump.
  return fits.length ? Math.min(...fits) : before;
}

/** "2026-12-01T09:30" (what a datetime-local field gives) in a zone, as an instant; NaN when it is not a time. */
export function localInputToUtc(value: string, tz: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!m || !isTimeZone(tz)) return Number.NaN;
  return wallToUtc({ year: +m[1], month: +m[2], day: +m[3], hour: +m[4], minute: +m[5] }, tz);
}
