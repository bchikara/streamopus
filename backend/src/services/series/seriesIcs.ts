import { foldLine, icsStamp, icsText, type IcsMethod } from '../inviteIcs';
import { allDates, rruleOf, type RepeatRule } from '../../utils/recurrence';
import { vtimezone, zonedStamp } from '../../utils/vtimezone';
import { wallToUtc } from '../social/zonedTime';

/**
 * Calendar files for a repeating booking (RFC 5545 / iTIP RFC 5546), the way
 * Google Calendar and Zoom send a recurring meeting: one event per person
 * with a zoned DTSTART, an RRULE and a VTIMEZONE (so 10:00 stays 10:00 across
 * DST), EXDATE for cancelled dates and an override (RECURRENCE-ID) for a date
 * changed on its own. A change to one date is sent as just that override; a
 * cancelled date as a CANCEL with its RECURRENCE-ID; a cancelled series as a
 * CANCEL of the whole event. Same UID throughout, SEQUENCE raised each time.
 * Pure: no env, no database.
 */

export interface SeriesShape {
  id: string;
  name: string;
  description?: string;
  timezone: string;
  startTime: string;
  endTime: string;
  rule: RepeatRule;
  exdates: string[];
}

export interface SeriesOverride {
  /** The original day of the date (RECURRENCE-ID). */
  day: string;
  start: number;
  end: number;
  title: string;
}

export interface SeriesIcsPerson {
  sequence: number;
  link: string;
  organizer: { name: string; email: string };
  attendee: { email: string; role: 'guest' | 'producer' };
  stamp?: number;
}

/** One UID per series and person, so each person's calendar entry can change on its own. */
export const seriesUid = (seriesId: string, email: string): string => `series-${seriesId}-${email.trim().toLowerCase()}@cue`;

const icsParam = (v: string): string => `"${v.replace(/["\r\n]/g, '').slice(0, 100)}"`;

/** Start and end of the series on a given day, as instants (end past midnight moves to the next day). */
export function slotOn(s: Pick<SeriesShape, 'timezone' | 'startTime' | 'endTime'>, day: string): { start: number; end: number } {
  const [y, mo, d] = day.split('-').map(Number);
  const at = (hm: string) => { const [h, mi] = hm.split(':').map(Number); return wallToUtc({ year: y, month: mo, day: d, hour: h, minute: mi }, s.timezone); };
  const start = at(s.startTime);
  let end = at(s.endTime);
  if (!(end > start)) {
    const next = new Date(Date.UTC(y, mo - 1, d + 1));
    const [h, mi] = s.endTime.split(':').map(Number);
    end = wallToUtc({ year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: next.getUTCDate(), hour: h, minute: mi }, s.timezone);
  }
  return { start, end };
}

function people(p: SeriesIcsPerson): string[] {
  return [
    `ORGANIZER;CN=${icsParam(p.organizer.name)}:mailto:${p.organizer.email}`,
    `ATTENDEE;ROLE=${p.attendee.role === 'producer' ? 'CHAIR' : 'REQ-PARTICIPANT'};PARTSTAT=NEEDS-ACTION;RSVP=FALSE:mailto:${p.attendee.email}`,
  ];
}

function head(method: IcsMethod): string[] {
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Cue//Series//EN', 'CALSCALE:GREGORIAN', `METHOD:${method}`];
}

const finish = (lines: string[]): string => lines.map(foldLine).join('\r\n') + '\r\n';

function describe(s: SeriesShape, link: string): string[] {
  return [
    `DESCRIPTION:${icsText([s.description, `Join: ${link}`, 'The same link opens each date.'].filter(Boolean).join('\n\n'))}`,
    `LOCATION:${icsText(link)}`, `URL:${link}`,
  ];
}

function zoneBlock(s: SeriesShape): string[] {
  const days = allDates(s.rule);
  const first = slotOn(s, days[0] ?? s.rule.startDate).start;
  const last = slotOn(s, days[days.length - 1] ?? s.rule.startDate).end;
  return vtimezone(s.timezone, first, last);
}

/** The RRULE line; a series ending on a day gets UNTIL = its last date's start in UTC. */
export function rruleLine(s: SeriesShape): string {
  const days = allDates(s.rule);
  const until = s.rule.until !== undefined && days.length ? icsStamp(slotOn(s, days[days.length - 1]).start) : undefined;
  return `RRULE:${rruleOf(s.rule, until)}`;
}

function overrideEvent(s: SeriesShape, o: SeriesOverride, p: SeriesIcsPerson, cancelled: boolean): string[] {
  const original = slotOn(s, o.day).start;
  return [
    'BEGIN:VEVENT', `UID:${seriesUid(s.id, p.attendee.email)}`, `RECURRENCE-ID;TZID=${s.timezone}:${zonedStamp(original, s.timezone)}`,
    `SEQUENCE:${Math.max(0, Math.floor(p.sequence))}`, `DTSTAMP:${icsStamp(p.stamp ?? Date.now())}`,
    `DTSTART:${icsStamp(o.start)}`, `DTEND:${icsStamp(o.end)}`,
    `SUMMARY:${icsText(cancelled ? `Cancelled: ${o.title}` : o.title)}`,
    ...(cancelled ? [] : describe(s, p.link)),
    ...people(p), `STATUS:${cancelled ? 'CANCELLED' : 'CONFIRMED'}`, 'END:VEVENT',
  ];
}

/** The whole series (REQUEST), with its cancelled dates and the dates changed on their own. */
export function seriesIcs(s: SeriesShape, p: SeriesIcsPerson, overrides: SeriesOverride[] = []): string {
  const first = slotOn(s, s.rule.startDate);
  const tz = s.timezone;
  const exdates = s.exdates.filter((d) => d >= s.rule.startDate).map((d) => zonedStamp(slotOn(s, d).start, tz));
  const master = [
    'BEGIN:VEVENT', `UID:${seriesUid(s.id, p.attendee.email)}`, `SEQUENCE:${Math.max(0, Math.floor(p.sequence))}`, `DTSTAMP:${icsStamp(p.stamp ?? Date.now())}`,
    `DTSTART;TZID=${tz}:${zonedStamp(first.start, tz)}`, `DTEND;TZID=${tz}:${zonedStamp(first.end, tz)}`,
    rruleLine(s), ...(exdates.length ? [`EXDATE;TZID=${tz}:${exdates.join(',')}`] : []),
    `SUMMARY:${icsText(s.name)}`, ...describe(s, p.link), ...people(p), 'STATUS:CONFIRMED', 'TRANSP:OPAQUE', 'END:VEVENT',
  ];
  const changed = overrides.filter((o) => !s.exdates.includes(o.day)).flatMap((o) => overrideEvent(s, o, p, false));
  return finish([...head('REQUEST'), ...zoneBlock(s), ...master, ...changed, 'END:VCALENDAR']);
}

/** One date changed (REQUEST) or cancelled (CANCEL), leaving the rest of the series as it is. */
export function occurrenceIcs(s: SeriesShape, o: SeriesOverride, p: SeriesIcsPerson, method: IcsMethod): string {
  return finish([...head(method), ...zoneBlock(s), ...overrideEvent(s, o, p, method === 'CANCEL'), 'END:VCALENDAR']);
}

/** The whole series called off. */
export function seriesCancelIcs(s: SeriesShape, p: SeriesIcsPerson): string {
  const first = slotOn(s, s.rule.startDate);
  const tz = s.timezone;
  return finish([
    ...head('CANCEL'), ...zoneBlock(s),
    'BEGIN:VEVENT', `UID:${seriesUid(s.id, p.attendee.email)}`, `SEQUENCE:${Math.max(0, Math.floor(p.sequence))}`, `DTSTAMP:${icsStamp(p.stamp ?? Date.now())}`,
    `DTSTART;TZID=${tz}:${zonedStamp(first.start, tz)}`, `DTEND;TZID=${tz}:${zonedStamp(first.end, tz)}`, rruleLine(s),
    `SUMMARY:${icsText(`Cancelled: ${s.name}`)}`, ...people(p), 'STATUS:CANCELLED', 'END:VEVENT', 'END:VCALENDAR',
  ]);
}
