// Standalone check for repeating bookings and the post-show recap rules
// (utils/recurrence.ts, utils/vtimezone.ts, services/series/seriesIcs.ts, utils/recapRules.ts).
//
//   run (from backend/):  npx tsx src/services/series/__checks__/series-rules.check.ts
//
// Asserts the dates of weekly, every-2-weeks and monthly (n-th and last weekday) series, ends by
// count and by day, the input rules, the split helpers, RRULE text, a VTIMEZONE that has New
// York's real DST changes, a series file whose 10:00 stays 10:00 local across DST (zoned DTSTART +
// RRULE + EXDATE + RECURRENCE-ID override), the CANCEL files, and the recap's upload and clip
// states. Needs nothing running.

import { allDates, nthDate, occurrenceDate, readRepeat, repeatLabel, ruleBefore, ruleFrom, rruleOf, seriesLabel, weekOfMonth, type RepeatRule } from '../../../utils/recurrence';
import { offsetChanges, vtimezone, zonedStamp } from '../../../utils/vtimezone';
import { occurrenceIcs, seriesCancelIcs, seriesIcs, seriesUid, slotOn, type SeriesShape } from '../seriesIcs';
import { overallClips, personUpload, showLengthSec, takeClips } from '../../../utils/recapRules';
import { zonedParts } from '../../social/zonedTime';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const unfold = (ics: string) => ics.replace(/\r\n /g, '');
const lines = (ics: string) => unfold(ics).split('\r\n');

// Dates.
const weekly: RepeatRule = { freq: 'weekly', startDate: '2026-10-27', count: 4 };
check(JSON.stringify(allDates(weekly)) === JSON.stringify(['2026-10-27', '2026-11-03', '2026-11-10', '2026-11-17']), 'weekly by count', allDates(weekly));
check(occurrenceDate(weekly, 4) === null && occurrenceDate(weekly, -1) === null, 'past the count, or a negative index, is no date');
const biweekly: RepeatRule = { freq: 'biweekly', startDate: '2026-12-29', until: '2027-02-09' };
check(JSON.stringify(allDates(biweekly)) === JSON.stringify(['2026-12-29', '2027-01-12', '2027-01-26', '2027-02-09']), 'every 2 weeks until a day (inclusive), across the year', allDates(biweekly));
check(weekOfMonth('2026-12-08') === 2 && weekOfMonth('2026-12-29') === -1 && weekOfMonth('2026-12-28') === 4, 'week of month: 2nd, last (a 5th), 4th');
const monthly: RepeatRule = { freq: 'monthly', startDate: '2026-12-08', count: 4 };
check(JSON.stringify(allDates(monthly)) === JSON.stringify(['2026-12-08', '2027-01-12', '2027-02-09', '2027-03-09']), 'monthly on the second Tuesday', allDates(monthly));
const lastFri: RepeatRule = { freq: 'monthly', startDate: '2026-10-30', count: 3 };
check(JSON.stringify(allDates(lastFri)) === JSON.stringify(['2026-10-30', '2026-11-27', '2026-12-25']), 'monthly on the last Friday', allDates(lastFri));
check(repeatLabel(monthly) === 'Monthly on the second Tuesday' && repeatLabel(lastFri) === 'Monthly on the last Friday' && repeatLabel(biweekly) === 'Every 2 weeks on Tuesday', 'repeat words');
check(seriesLabel(weekly) === 'Weekly on Tuesday, 4 times' && seriesLabel(biweekly).endsWith('until Feb 9, 2027'), 'series words', [seriesLabel(weekly), seriesLabel(biweekly)]);

// Input.
check(readRepeat({ freq: 'weekly', count: 10 }, '2026-12-08').ok, 'weekly x10 accepted');
check(!readRepeat({ freq: 'daily', count: 3 }, '2026-12-08').ok, 'an unknown frequency is refused');
check(!readRepeat({ freq: 'weekly' }, '2026-12-08').ok && !readRepeat({ freq: 'weekly', count: 3, until: '2027-01-01' }, '2026-12-08').ok, 'exactly one end');
check(!readRepeat({ freq: 'weekly', count: 53 }, '2026-12-08').ok && !readRepeat({ freq: 'weekly', count: 1 }, '2026-12-08').ok, 'count 2..52');
check(!readRepeat({ freq: 'weekly', until: '2026-12-08' }, '2026-12-08').ok && !readRepeat({ freq: 'weekly', until: '2026-12-10' }, '2026-12-08').ok, 'an end on or before the second date is refused');
check(!readRepeat({ freq: 'monthly', until: '2029-12-08' }, '2026-12-08').ok, 'more than two years is refused');
check(!readRepeat({ freq: 'weekly', count: 3 }, '2026-02-30').ok, 'a day that does not exist is refused');

// Split helpers.
check(JSON.stringify(ruleBefore(weekly, 2)) === JSON.stringify({ freq: 'weekly', startDate: '2026-10-27', count: 2 }), 'cut short by count');
check(ruleBefore(biweekly, 2).until === '2027-01-25', 'cut short by day: the day before the split date', ruleBefore(biweekly, 2));
const rest = ruleFrom(weekly, 2);
check(rest.startDate === '2026-11-10' && rest.count === 2, 'the rest of a counted series', rest);
check(nthDate({ freq: 'weekly', startDate: '2026-11-10' }, 1) === '2026-11-17', 'nth date ignores the end');

// RRULE.
check(rruleOf(weekly) === 'FREQ=WEEKLY;INTERVAL=1;BYDAY=TU;COUNT=4', 'weekly RRULE', rruleOf(weekly));
check(rruleOf(biweekly, '20270209T150000Z') === 'FREQ=WEEKLY;INTERVAL=2;BYDAY=TU;UNTIL=20270209T150000Z', 'every 2 weeks RRULE with UNTIL', rruleOf(biweekly, '20270209T150000Z'));
check(rruleOf(monthly) === 'FREQ=MONTHLY;BYDAY=2TU;COUNT=4' && rruleOf(lastFri) === 'FREQ=MONTHLY;BYDAY=-1FR;COUNT=3', 'monthly RRULEs', [rruleOf(monthly), rruleOf(lastFri)]);

// Time zones and DST: New York falls back on 2026-11-01 and springs forward on 2027-03-14.
const ny = offsetChanges('America/New_York', Date.UTC(2026, 9, 1), Date.UTC(2027, 3, 1));
check(ny.length === 2 && ny[0].at === Date.UTC(2026, 10, 1, 6, 0) && ny[1].at === Date.UTC(2027, 2, 14, 7, 0), 'New York DST changes found to the minute', ny);
const vtz = vtimezone('America/New_York', Date.UTC(2026, 9, 27), Date.UTC(2027, 3, 1)).join('\n');
check(vtz.includes('BEGIN:STANDARD\nDTSTART:20261101T020000\nTZOFFSETFROM:-0400\nTZOFFSETTO:-0500'), 'VTIMEZONE fall-back observance', vtz);
check(vtz.includes('BEGIN:DAYLIGHT\nDTSTART:20270314T020000\nTZOFFSETFROM:-0500\nTZOFFSETTO:-0400'), 'VTIMEZONE spring-forward observance', vtz);
check(!vtimezone('Asia/Kolkata', Date.UTC(2026, 0, 1), Date.UTC(2027, 0, 1)).join('\n').includes('DAYLIGHT'), 'no DST, no daylight observance');

const show: SeriesShape = { id: '6af40471c845a38a4dc6ee15', name: 'Weekly; show, live', timezone: 'America/New_York', startTime: '10:00', endTime: '11:00', rule: weekly, exdates: ['2026-11-10'] };
const days = allDates(show.rule).map((d) => slotOn(show, d).start);
check(days.every((t) => { const p = zonedParts(t, 'America/New_York'); return p.hour === 10 && p.minute === 0; }), '10:00 local on every date, across the DST change', days.map((t) => new Date(t).toISOString()));
check(days[0] === Date.UTC(2026, 9, 27, 14, 0) && days[1] === Date.UTC(2026, 10, 3, 15, 0), 'the UTC hour moves with DST', days.map((t) => new Date(t).toISOString()));
check(slotOn({ ...show, startTime: '23:30', endTime: '00:30' }, '2026-10-27').end - slotOn({ ...show, startTime: '23:30', endTime: '00:30' }, '2026-10-27').start === 3_600_000, 'an end past midnight is the next day');
check(zonedStamp(Date.UTC(2026, 9, 27, 14, 0), 'America/New_York') === '20261027T100000', 'zoned stamp');

const person = { sequence: 3, link: 'https://cue.example/join/series123456', organizer: { name: 'Vee', email: 'host@cue.example' }, attendee: { email: 'sam@example.com', role: 'guest' as const }, stamp: Date.UTC(2026, 9, 1) };
const override = { day: '2026-11-17', start: Date.UTC(2026, 10, 17, 17, 0), end: Date.UTC(2026, 10, 17, 18, 0), title: 'Weekly; show, live' };
const ics = seriesIcs(show, person, [override]);
const L = lines(ics);
check(L.includes('METHOD:REQUEST') && L.includes('BEGIN:VTIMEZONE') && L.includes('TZID:America/New_York'), 'series REQUEST with its time zone');
check(L.includes('DTSTART;TZID=America/New_York:20261027T100000') && L.includes('DTEND;TZID=America/New_York:20261027T110000'), 'zoned DTSTART/DTEND');
check(L.includes('RRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=TU;COUNT=4'), 'the series file has an RRULE', L.filter((l) => l.startsWith('RRULE')));
check(L.includes('EXDATE;TZID=America/New_York:20261110T100000'), 'a cancelled date is an EXDATE');
check(L.includes('RECURRENCE-ID;TZID=America/New_York:20261117T100000') && L.includes('DTSTART:20261117T170000Z'), 'a date changed on its own is an override');
check(L.filter((l) => l === `UID:${seriesUid(show.id, 'Sam@Example.com')}`).length === 2 && L.includes('SEQUENCE:3'), 'one UID (lower-cased address) for the series and its override');
check(L.includes('SUMMARY:Weekly\\; show\\, live'), 'text escaped');
check(unfold(ics).split('\r\n').length === ics.split('\r\n').length - (ics.match(/\r\n /g)?.length ?? 0), 'lines folded');
const untilIcs = lines(seriesIcs({ ...show, rule: biweekly, exdates: [] }, person));
check(untilIcs.includes(`RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU;UNTIL=20270209T150000Z`), 'UNTIL is the last date in UTC', untilIcs.filter((l) => l.startsWith('RRULE')));
const one = lines(occurrenceIcs(show, override, person, 'CANCEL'));
check(one.includes('METHOD:CANCEL') && one.includes('STATUS:CANCELLED') && one.includes('RECURRENCE-ID;TZID=America/New_York:20261117T100000') && !one.some((l) => l.startsWith('RRULE')), 'one date cancelled: CANCEL with its RECURRENCE-ID only');
const all = lines(seriesCancelIcs(show, person));
check(all.includes('METHOD:CANCEL') && all.includes('STATUS:CANCELLED') && !all.some((l) => l.startsWith('RECURRENCE-ID')), 'the whole series cancelled');

// Recap: uploads.
const now = 1_000_000;
const none = { total: 0, done: 0, failed: 0 };
check(personUpload({ live: { phase: 'uploading', percent: 42, secondsLeft: 30, at: now - 1000 }, pieces: none, parts: [] }, now).state === 'uploading', 'a fresh report shows the live bar');
check(personUpload({ live: { phase: 'uploading', percent: 42, secondsLeft: 30, at: now - 60_000 }, pieces: { total: 4, done: 3, failed: 0 }, parts: [] }, now).percent === 75, 'a stale report falls back to the pieces');
check(personUpload({ live: null, pieces: { total: 4, done: 4, failed: 0 }, parts: ['assembling'] }, now).state === 'finishing', 'all pieces in, assembling: finishing');
check(personUpload({ live: null, pieces: { total: 4, done: 4, failed: 0 }, parts: ['ready', 'ready'] }, now).state === 'saved', 'every part ready: saved');
check(personUpload({ live: null, pieces: none, parts: ['ready', 'error'] }, now).state === 'failed', 'a failed part is said');
check(personUpload({ live: null, pieces: none, parts: [] }, now).state === 'not-recorded', 'nothing recorded');

// Recap: clips.
check(takeClips({ status: 'processing', clipJob: false, clips: 0 }).state === 'waiting-upload', 'clips wait for the upload');
check(takeClips({ status: 'ready', transcriptStatus: 'processing', transcriptProgress: 40.4, clipJob: false, clips: 0 }).progress === 40, 'transcribing with its progress');
check(takeClips({ status: 'ready', transcriptStatus: 'completed', clipJob: true, clips: 0 }).state === 'finding', 'a clip job running: finding');
check(takeClips({ status: 'ready', transcriptStatus: 'completed', clipJob: false, clips: 6 }).state === 'ready', 'clips found');
check(takeClips({ status: 'ready', clipJob: false, clips: 0 }).state === 'not-started', 'no transcript yet: not started');
const both = overallClips([{ state: 'ready', count: 3, progress: 100 }, { state: 'transcribing', count: 0, progress: 20 }]);
check(both.state === 'transcribing' && both.count === 3, 'the show is ready only when no take is still on its way', both);
check(overallClips([{ state: 'ready', count: 3, progress: 100 }, { state: 'none-found', count: 0, progress: null }]).state === 'ready', 'ready with clips from one take');
check(showLengthSec(new Date(0), new Date(90_000), [10]) === 90 && showLengthSec(undefined, undefined, [10.4, 20]) === 30, 'show length');

process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
