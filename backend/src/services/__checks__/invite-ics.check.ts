// Standalone check for the invite calendar file and who hears what when a booking changes
// (services/inviteIcs.ts, services/inviteEmail.ts bookingSlot, services/bookingChanges.ts planBookingEmails).
//
//   run (from backend/):  npx tsx src/services/__checks__/invite-ics.check.ts
//
// Asserts REQUEST and CANCEL files (method, status, same UID, SEQUENCE as given), UTC times from a
// booking's wall clock in several zones across daylight saving, escaping, 75-octet line folding that
// never splits a character, and the plan: a move updates everyone still invited, a cancel tells
// everyone emailed, a removal tells only that person, nothing twice. Needs nothing running.

import { foldLine, inviteIcs, inviteUid, type IcsEvent } from '../inviteIcs';
import { bookingSlot } from '../inviteEmail';
import { planBookingEmails, slotKey, type BookingBefore } from '../bookingChanges';
import type { ISession } from '../../models/Session';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const unfold = (ics: string) => ics.replace(/\r\n /g, '');
const field = (ics: string, name: string) => unfold(ics).split('\r\n').find((l) => l.startsWith(`${name}:`) || l.startsWith(`${name};`))?.replace(/^[^:]*:/, '');

const base: IcsEvent = {
  method: 'REQUEST', uid: inviteUid('6af40471c845a38a4dc6ee15', ' Sam@Example.com '), sequence: 0,
  title: 'Episode 12; with Sam, live', start: Date.UTC(2026, 11, 1, 15, 0), end: Date.UTC(2026, 11, 1, 16, 0),
  link: 'https://cue.example/join/abc123', note: 'Bring your notes\nand headphones', organizer: { name: 'Vee "Host"', email: 'host@cue.example' },
  attendee: { email: 'sam@example.com', role: 'guest' }, stamp: Date.UTC(2026, 10, 24, 12, 0),
};

// REQUEST.
const req = inviteIcs(base);
check(field(req, 'METHOD') === 'REQUEST' && field(req, 'STATUS') === 'CONFIRMED', 'a new invite is METHOD:REQUEST, CONFIRMED', [field(req, 'METHOD'), field(req, 'STATUS')]);
check(field(req, 'UID') === '6af40471c845a38a4dc6ee15-sam@example.com@cue', 'UID is the booking and the address, lower-cased and trimmed', field(req, 'UID'));
check(field(req, 'SEQUENCE') === '0', 'SEQUENCE as given', field(req, 'SEQUENCE'));
check(field(req, 'DTSTART') === '20261201T150000Z' && field(req, 'DTEND') === '20261201T160000Z', 'start and end in UTC', [field(req, 'DTSTART'), field(req, 'DTEND')]);
check(field(req, 'DTSTAMP') === '20261124T120000Z', 'DTSTAMP from the given time');
check(field(req, 'SUMMARY') === 'Episode 12\\; with Sam\\, live', 'commas and semicolons escaped', field(req, 'SUMMARY'));
check(field(req, 'DESCRIPTION') === 'Bring your notes\\nand headphones\\n\\nJoin: https://cue.example/join/abc123', 'note and join link in the description', field(req, 'DESCRIPTION'));
check(/^ORGANIZER;CN="Vee Host":mailto:host@cue\.example$/m.test(unfold(req)), 'organizer named, quotes dropped from the parameter', unfold(req).match(/^ORGANIZER.*$/m)?.[0]);
check(/^ATTENDEE;ROLE=REQ-PARTICIPANT;[^:]*:mailto:sam@example\.com$/m.test(unfold(req)), 'guest is a required participant');
check(/ROLE=CHAIR/.test(inviteIcs({ ...base, attendee: { email: 'p@example.com', role: 'producer' } })), 'producer is CHAIR');
check(req.startsWith('BEGIN:VCALENDAR\r\n') && req.endsWith('END:VCALENDAR\r\n') && !/[^\r]\n/.test(req), 'CRLF line endings throughout');
check(req.split('\r\n').every((l) => Buffer.byteLength(l, 'utf8') <= 75), 'no line over 75 octets');

// Moved: same UID, higher SEQUENCE, still REQUEST.
const moved = inviteIcs({ ...base, sequence: 1, start: base.start + 86400000, end: base.end + 86400000 });
check(field(moved, 'UID') === field(req, 'UID') && field(moved, 'METHOD') === 'REQUEST', 'a new time keeps the UID and stays REQUEST');
check(Number(field(moved, 'SEQUENCE')) > Number(field(req, 'SEQUENCE')) && field(moved, 'DTSTART') === '20261202T150000Z', 'a new time raises SEQUENCE and moves DTSTART', [field(moved, 'SEQUENCE'), field(moved, 'DTSTART')]);

// Cancelled.
const cancel = inviteIcs({ ...base, method: 'CANCEL', sequence: 2 });
check(field(cancel, 'METHOD') === 'CANCEL' && field(cancel, 'STATUS') === 'CANCELLED', 'cancel is METHOD:CANCEL, CANCELLED', [field(cancel, 'METHOD'), field(cancel, 'STATUS')]);
check(field(cancel, 'UID') === field(req, 'UID') && field(cancel, 'SEQUENCE') === '2', 'cancel keeps the UID with the higher SEQUENCE');
check(inviteIcs({ ...base, sequence: -3.7 }).includes('SEQUENCE:0\r\n'), 'SEQUENCE never negative or fractional');

// Folding: 75 octets, then CRLF + space, never inside a character.
const long = `SUMMARY:${'é'.repeat(80)}`;
const folded = foldLine(long);
check(folded.split('\r\n').every((l) => Buffer.byteLength(l, 'utf8') <= 75), 'folded lines fit 75 octets', folded.split('\r\n').map((l) => Buffer.byteLength(l, 'utf8')));
check(folded.replace(/\r\n /g, '') === long, 'unfolding gives the line back');
check(!folded.includes('�') && folded.split('\r\n').slice(1).every((l) => l.startsWith(' ')), 'continuation lines start with a space');
check(foldLine('SHORT:x') === 'SHORT:x', 'short lines untouched');

// Time zones: the booking's wall clock in its own zone becomes the right instant, across daylight saving.
const zones: Array<[string, string, string, number]> = [
  ['America/New_York', '2026-07-15', '10:00', Date.UTC(2026, 6, 15, 14, 0)],
  ['America/New_York', '2026-12-15', '10:00', Date.UTC(2026, 11, 15, 15, 0)],
  ['Europe/London', '2026-07-15', '09:30', Date.UTC(2026, 6, 15, 8, 30)],
  ['Asia/Kolkata', '2026-12-15', '18:00', Date.UTC(2026, 11, 15, 12, 30)],
  ['Australia/Sydney', '2026-12-15', '08:00', Date.UTC(2026, 11, 14, 21, 0)],
  ['UTC', '2026-12-15', '23:00', Date.UTC(2026, 11, 15, 23, 0)],
];
for (const [tz, day, at, want] of zones) {
  const slot = bookingSlot(new Date(`${day}T00:00:00.000Z`), at, at, tz);
  check(slot?.start === want, `${tz} ${day} ${at} is ${new Date(want).toISOString()}`, slot && new Date(slot.start).toISOString());
}
const overnight = bookingSlot('2026-12-15', '23:30', '00:30', 'UTC');
check(overnight !== null && overnight.end - overnight.start === 3600000, 'a booking past midnight ends the next day');

// Who hears what.
const sam = { email: 'sam@example.com', role: 'guest' as const };
const pat = { email: 'pat@example.com', role: 'producer' as const };
const invited = (people: Array<{ email: string; role: 'guest' | 'producer' }>) => people.map((p) => ({ ...p, invitedAt: new Date() })) as ISession['invitees'];
const booking = { date: new Date('2026-12-01T00:00:00Z'), startTime: '10:00', endTime: '11:00', timezone: 'UTC' };
const before: BookingBefore = { slot: slotKey(booking), status: 'scheduled', emailed: [sam, pat] };
const movedSlot = slotKey({ ...booking, startTime: '12:00' });

let plan = planBookingEmails(before, { slot: movedSlot, status: 'scheduled', invitees: invited([sam, pat]) });
check(plan.update.length === 2 && !plan.cancelAll.length && !plan.removed.length, 'a move updates everyone still invited', plan);
plan = planBookingEmails(before, { slot: before.slot, status: 'scheduled', invitees: invited([sam, pat]) });
check(!plan.update.length && !plan.cancelAll.length && !plan.removed.length, 'no change, no email', plan);
plan = planBookingEmails(before, { slot: before.slot, status: 'cancelled', invitees: invited([sam, pat]) });
check(plan.cancelAll.length === 2 && !plan.update.length, 'a cancel tells everyone emailed', plan);
plan = planBookingEmails({ ...before, status: 'cancelled' }, { slot: movedSlot, status: 'cancelled', invitees: invited([sam, pat]) });
check(!plan.cancelAll.length && !plan.update.length, 'an already cancelled booking sends nothing again', plan);
plan = planBookingEmails(before, { slot: before.slot, status: 'scheduled', invitees: invited([{ ...pat, email: 'PAT@example.com' }]) });
check(plan.removed.length === 1 && plan.removed[0].email === 'sam@example.com' && !plan.update.length, 'a removal tells only that person (addresses match in any case)', plan);
plan = planBookingEmails(before, { slot: movedSlot, status: 'scheduled', invitees: [{ email: 'new@example.com', role: 'guest' }, ...invited([pat])] as ISession['invitees'] });
check(plan.removed.length === 1 && plan.update.length === 1 && plan.update[0].email === 'pat@example.com', 'moved with one removed: the removed one is cancelled, the never-emailed one is not mailed, the rest updated', plan);

process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
