import { foldLine, icsStamp, icsText } from './inviteIcs';
import type { FieldAnswer, WebinarField } from '../utils/webinarRules';

/**
 * Add-to-calendar for a registrant: a METHOD:PUBLISH event (an entry the
 * person saves, not a meeting request they answer), with their personal watch
 * link as the location, and the same event as a Google Calendar link. Times
 * in UTC so every calendar shows them in its own zone. Also the registrant
 * CSV the host downloads. Pure.
 */

export interface WebinarEvent {
  uid: string;
  title: string;
  start: number;
  end: number;
  url: string;
  description?: string;
  stamp?: number;
}

export function webinarIcs(e: WebinarEvent): string {
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Cue//Webinar//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
    `UID:${e.uid}@cue`, `DTSTAMP:${icsStamp(e.stamp ?? Date.now())}`, `DTSTART:${icsStamp(e.start)}`, `DTEND:${icsStamp(e.end)}`,
    `SUMMARY:${icsText(e.title)}`,
    `DESCRIPTION:${icsText([e.description, `Watch: ${e.url}`].filter(Boolean).join('\n\n'))}`,
    `LOCATION:${icsText(e.url)}`, `URL:${e.url}`, 'STATUS:CONFIRMED', 'TRANSP:OPAQUE',
    'END:VEVENT', 'END:VCALENDAR',
  ];
  return lines.map(foldLine).join('\r\n') + '\r\n';
}

export function googleCalendarLink(e: WebinarEvent): string {
  const q = new URLSearchParams({
    action: 'TEMPLATE', text: e.title, dates: `${icsStamp(e.start)}/${icsStamp(e.end)}`,
    details: [e.description, `Watch: ${e.url}`].filter(Boolean).join('\n\n'), location: e.url,
  });
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}

/** A cell for a spreadsheet: quoted, and a leading = + - @ (a formula) defused with an apostrophe (OWASP CSV injection). */
export function csvCell(v: string): string {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return `"${safe.replace(/"/g, '""')}"`;
}

export interface CsvRow { name: string; email: string; registeredAt: Date; answers: FieldAnswer[]; unsubscribed: boolean }

export function registrantsCsv(fields: WebinarField[], rows: CsvRow[]): string {
  const head = ['Name', 'Email', 'Registered (UTC)', ...fields.map((f) => f.label), 'Emails'];
  const body = rows.map((r) => [
    r.name, r.email, r.registeredAt.toISOString().replace('T', ' ').slice(0, 16),
    ...fields.map((f) => r.answers.find((a) => a.fieldId === f.id)?.value ?? ''),
    r.unsubscribed ? 'Unsubscribed' : 'Subscribed',
  ]);
  return [head, ...body].map((cells) => cells.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
