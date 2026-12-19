import type { Session } from '@/contexts/SessionContext';

/**
 * Booking times. A booking is stored as a calendar day, wall-clock start and
 * end, and the host's time zone; these turn that into real instants so a
 * booking made in New York shows the right hour to a host in Delhi.
 */

/** Offset of `tz` from UTC at `utcMs`, in ms. */
function offsetAt(utcMs: number, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(utcMs));
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour') % 24, n('minute'), n('second')) - utcMs;
}

/** The instant a wall-clock time on a day happens in a time zone. */
export function zonedInstant(ymd: string, hm: string, tz: string): number {
  const [y, mo, d] = ymd.slice(0, 10).split('-').map(Number);
  const [h, mi] = (/^\d{1,2}:\d{2}$/.test(hm) ? hm : '00:00').split(':').map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  if (Number.isNaN(wall)) return Number.NaN;
  try {
    const first = wall - offsetAt(wall, tz);
    return wall - offsetAt(first, tz);
  } catch {
    return new Date(`${ymd.slice(0, 10)}T${hm.padStart(5, '0')}`).getTime();
  }
}

export interface Slot { start: number; end: number }

/** Start and end of a booking; an end at or before the start means it runs past midnight. */
export function slotOf(s: Pick<Session, 'date' | 'startTime' | 'endTime' | 'timezone'>): Slot {
  const ymd = String(s.date).slice(0, 10);
  const tz = s.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const start = zonedInstant(ymd, s.startTime, tz);
  let end = zonedInstant(ymd, s.endTime || s.startTime, tz);
  if (!(end > start)) end += 86400000;
  return { start, end };
}

/** Booked ahead or has guests. "Start a take" also makes a session dated right now; that is a take, not a booking. */
export const isBooking = (s: Session, slot: Slot) => (s.invitees?.length ?? 0) > 0 || slot.start - +new Date(s.createdAt) > 30 * 60000;

export const clock = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

export function dayLabel(at: number): string {
  const d = new Date(at); const t = new Date();
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  if (same(d, t)) return 'Today';
  const n = new Date(t); n.setDate(t.getDate() + 1);
  if (same(d, n)) return 'Tomorrow';
  return d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', ...(d.getFullYear() === t.getFullYear() ? {} : { year: 'numeric' }) });
}

export function lengthLabel(ms: number): string {
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60); const r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}

export function untilLabel(slot: Slot, now = Date.now()): string {
  if (now >= slot.start && now < slot.end) return 'Happening now';
  const m = Math.round((slot.start - now) / 60000);
  if (m < 1) return 'Starting now';
  if (m < 60) return `In ${m} min`;
  if (m < 24 * 60) return `In ${Math.round(m / 60)} h`;
  const d = Math.round(m / 1440);
  return d === 1 ? 'In 1 day' : `In ${d} days`;
}

/** Short zone name, e.g. "EST", for the host's own reference. */
export function zoneName(tz: string, at = Date.now()): string {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' }).formatToParts(new Date(at)).find((p) => p.type === 'timeZoneName')?.value ?? tz;
  } catch { return tz; }
}

export const guestLink = (token?: string) => (token && typeof window !== 'undefined' ? `${window.location.origin}/join/${token}` : '');

const utcStamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

function details(s: Session): string {
  const link = guestLink(s.shareToken);
  return [s.description, link && `Join the recording: ${link}`].filter(Boolean).join('\n\n');
}

/** Google Calendar "add event" link with the guest link in the details. */
export function googleCalendarUrl(s: Session): string {
  const { start, end } = slotOf(s);
  const q = new URLSearchParams({ action: 'TEMPLATE', text: s.name, dates: `${utcStamp(start)}/${utcStamp(end)}`, details: details(s) });
  const link = guestLink(s.shareToken);
  if (link) q.set('location', link);
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}

const icsText = (v: string) => v.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/[,;]/g, (c) => `\\${c}`);

/** An .ics file for Apple Calendar and Outlook, which hosts can also forward to guests. */
export function downloadIcs(s: Session): void {
  const { start, end } = slotOf(s);
  const link = guestLink(s.shareToken);
  const ics = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Cue//Booking//EN', 'BEGIN:VEVENT',
    `UID:${s.id}@cue`, `DTSTAMP:${utcStamp(Date.now())}`, `DTSTART:${utcStamp(start)}`, `DTEND:${utcStamp(end)}`,
    `SUMMARY:${icsText(s.name)}`, `DESCRIPTION:${icsText(details(s))}`, ...(link ? [`LOCATION:${icsText(link)}`, `URL:${link}`] : []),
    'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n');
  const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
  const a = document.createElement('a');
  a.href = url; a.download = `${s.name.replace(/[^\w -]+/g, '').trim() || 'booking'}.ics`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
