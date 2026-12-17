/**
 * Open times shown in the guest's own zone (Calendly's picker: days down the
 * side, that day's times beside). Pure: lib/booking/__checks__/slots.check.mjs
 * pins it. Instants come from the server; this only groups and words them.
 */

export interface DayGroup { key: string; label: string; starts: number[] }

const parts = (ms: number, tz: string) => {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  return f.format(new Date(ms));
};

/** Starts grouped by the calendar day they fall on in `tz`, soonest first. */
export function groupByDay(starts: number[], tz: string, locale?: string): DayGroup[] {
  const out: DayGroup[] = [];
  for (const s of [...starts].sort((a, b) => a - b)) {
    const key = parts(s, tz);
    let g = out[out.length - 1];
    if (!g || g.key !== key) {
      g = { key, label: new Intl.DateTimeFormat(locale, { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(s)), starts: [] };
      out.push(g);
    }
    g.starts.push(s);
  }
  return out;
}

export const timeLabel = (ms: number, tz: string, locale?: string): string =>
  new Intl.DateTimeFormat(locale, { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(new Date(ms));

export const whenLabel = (ms: number, tz: string, locale?: string): string =>
  new Intl.DateTimeFormat(locale, { timeZone: tz, weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(ms));

/** The visitor's zone, else UTC. */
export function ownZone(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
}

/** Zones to pick from: the browser's list when it has one, else a short list; `keep` is always in it. */
export function zoneChoices(keep: string[]): string[] {
  let all: string[] = [];
  try { all = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? []; } catch { all = []; }
  const base = all.length ? all : ['UTC', 'America/Los_Angeles', 'America/Denver', 'America/Chicago', 'America/New_York', 'Europe/London', 'Europe/Berlin', 'Asia/Kolkata', 'Asia/Tokyo', 'Australia/Sydney'];
  return [...new Set([...keep.filter(Boolean), ...base])];
}

export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
