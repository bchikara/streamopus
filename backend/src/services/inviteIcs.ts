/**
 * The calendar file sent with an invite (RFC 5545 / iTIP RFC 5546), the way
 * Calendly and Zoom scheduling do it: METHOD:REQUEST with one stable UID per
 * person and booking, so a moved time (same UID, higher SEQUENCE) updates the
 * event already in their calendar instead of adding a second one, and
 * METHOD:CANCEL with the same UID and a higher SEQUENCE removes it. Times are
 * written in UTC (the trailing Z), so every calendar shows them in its own
 * zone. Pure: no env, no database.
 */

export type IcsMethod = 'REQUEST' | 'CANCEL';

export interface IcsEvent {
  method: IcsMethod;
  /** Stable for this person and booking (inviteUid); "@cue" is appended. */
  uid: string;
  /** Raised on every change; a calendar ignores an update whose SEQUENCE is not higher than what it holds. */
  sequence: number;
  title: string;
  start: number;
  end: number;
  link: string;
  note?: string;
  organizer: { name: string; email: string };
  attendee: { email: string; role: 'guest' | 'producer' };
  /** Defaults to now; fixed in checks. */
  stamp?: number;
}

/** 20261124T150000Z */
export const icsStamp = (ms: number): string => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

export const icsText = (v: string): string => v.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/[,;]/g, (c) => `\\${c}`);

/** Parameter values (CN) are quoted; quotes and line breaks cannot appear inside. */
const icsParam = (v: string): string => `"${v.replace(/["\r\n]/g, '').slice(0, 100)}"`;

const MAX_LINE_OCTETS = 75;

/** Lines over 75 octets are folded: CRLF then one space (RFC 5545 3.1), never inside a UTF-8 character. */
export function foldLine(line: string): string {
  if (Buffer.byteLength(line, 'utf8') <= MAX_LINE_OCTETS) return line;
  const parts: string[] = [];
  let current = '';
  let size = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch, 'utf8');
    const limit = parts.length === 0 ? MAX_LINE_OCTETS : MAX_LINE_OCTETS - 1;
    if (size + n > limit) { parts.push(current); current = ''; size = 0; }
    current += ch; size += n;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

export function inviteIcs(e: IcsEvent): string {
  const cancel = e.method === 'CANCEL';
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Cue//Invite//EN', 'CALSCALE:GREGORIAN', `METHOD:${e.method}`, 'BEGIN:VEVENT',
    `UID:${e.uid}@cue`, `SEQUENCE:${Math.max(0, Math.floor(e.sequence))}`, `DTSTAMP:${icsStamp(e.stamp ?? Date.now())}`,
    `DTSTART:${icsStamp(e.start)}`, `DTEND:${icsStamp(e.end)}`,
    `SUMMARY:${icsText(cancel ? `Cancelled: ${e.title}` : e.title)}`,
    `DESCRIPTION:${icsText(cancel ? 'This session was cancelled.' : [e.note, `Join: ${e.link}`].filter(Boolean).join('\n\n'))}`,
    `LOCATION:${icsText(e.link)}`, `URL:${e.link}`,
    `ORGANIZER;CN=${icsParam(e.organizer.name)}:mailto:${e.organizer.email}`,
    `ATTENDEE;ROLE=${e.attendee.role === 'producer' ? 'CHAIR' : 'REQ-PARTICIPANT'};PARTSTAT=NEEDS-ACTION;RSVP=FALSE:mailto:${e.attendee.email}`,
    `STATUS:${cancel ? 'CANCELLED' : 'CONFIRMED'}`, 'TRANSP:OPAQUE',
    'END:VEVENT', 'END:VCALENDAR',
  ];
  return lines.map(foldLine).join('\r\n') + '\r\n';
}

/** One UID per booking and person, so each person's calendar entry can be moved or cancelled on its own. */
export const inviteUid = (sessionId: string, email: string): string => `${sessionId}-${email.trim().toLowerCase()}`;
