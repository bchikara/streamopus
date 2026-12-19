// Standalone check for meeting notes by rules, edited-notes checks and search across meetings
// (utils/meetingNotes.ts, utils/meetingNotesText.ts, utils/meetingSearch.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/meeting-notes.check.ts
//
// Asserts: "I'll" makes the speaker the owner; "Sam, can you" and "Sam will" make Sam the owner;
// a name not in the meeting never becomes an owner; due dates resolve from the meeting's date
// (weekday, tomorrow, end of week, next week, month day); decisions are found; the summary is
// sentences from the meeting; ticks survive a rewrite; edited notes refuse unknown owners, bad
// dates and duplicate ids; search ranks lines with every word first, links each hit to its line
// and time, and caps hits per meeting.

import { actionOwner, dueDateIn, keepDone, writeNotes, type NoteLine } from '../meetingNotes';
import { checkEditedNotes, clockOf } from '../meetingNotesText';
import { PER_MEETING, queryTerms, searchMeetings } from '../meetingSearch';

let failed = 0;
const t = (name: string, ok: boolean, got?: unknown): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${ok || got === undefined ? '' : ` -> ${JSON.stringify(got)}`}\n`);
};

// Wednesday 2026-11-25.
const START = new Date('2026-11-25T15:00:00Z');
const people = [{ userId: 'u1', name: 'Riya Shah' }, { userId: 'u2', name: 'Sam Lee' }, { userId: 'u3', name: 'Ana' }];
let n = 0;
const line = (userId: string, name: string, text: string): NoteLine => ({ id: `l${n}`, userId, name, startMs: (n++) * 10_000, text });
const lines: NoteLine[] = [
  line('u1', 'Riya Shah', 'Good morning everyone. The launch plan for the mobile app is almost ready and the budget review is the main topic.'),
  line('u2', 'Sam Lee', "Okay, I'll send the updated budget spreadsheet by Friday."),
  line('u1', 'Riya Shah', 'Sam, can you also check the vendor contract before the review?'),
  line('u3', 'Ana', 'We decided to move the mobile app launch to January.'),
  line('u1', 'Riya Shah', 'Action item: Ana will draft the launch announcement by tomorrow.'),
  line('u2', 'Sam Lee', 'Bob will handle the press list.'),
  line('u1', 'Riya Shah', "Let's go with the blue design for the launch page."),
  line('u3', 'Ana', 'The mobile app launch budget depends on the vendor contract and the spreadsheet numbers.'),
];

const notes = writeNotes(lines, people, START);
const sam = notes.actions.find((a) => /budget spreadsheet/.test(a.text));
t("I'll: the speaker owns it", sam?.owner === 'Sam Lee' && sam.ownerUserId === 'u2', sam);
t('by Friday: the Friday after a Wednesday meeting', sam?.due === '2026-11-27' && sam.dueText === 'by Friday', sam);
t('filler at the start is dropped', sam?.text.startsWith("I'll send") === true, sam?.text);
t('the action links to its line and time', sam?.lineId === 'l1' && sam.startMs === 10_000, sam);
const vendor = notes.actions.find((a) => /vendor contract before/.test(a.text));
t('"Sam, can you": Sam owns it, not the speaker', vendor?.ownerUserId === 'u2', vendor);
const ana = notes.actions.find((a) => /announcement/.test(a.text));
t('"Ana will": Ana owns it', ana?.ownerUserId === 'u3', ana);
t('tomorrow: the day after the meeting', ana?.due === '2026-11-26', ana);
t('"Action item:" prefix is dropped', ana?.text.startsWith('Ana will draft') === true, ana?.text);
const bob = notes.actions.find((a) => /press list/.test(a.text));
t('a name not in the meeting never becomes an owner', !bob || bob.ownerUserId === undefined || bob.ownerUserId === 'u2', bob);
t('decisions are found', notes.decisions.length === 2 && notes.decisions.some((d) => /January/.test(d.text)) && notes.decisions.some((d) => /blue design/.test(d.text)), notes.decisions);
t('summary is sentences from the meeting', notes.summary.length > 20 && /mobile app/i.test(notes.summary), notes.summary);
t('nothing in an empty meeting', (() => { const e = writeNotes([], people, START); return e.summary === '' && !e.actions.length && !e.decisions.length; })());
t('plain talk is not an action', actionOwner({ text: 'The weather was nice.', speaker: people[0] }, people) === null);

t('end of week: Friday', dueDateIn('done by end of the week', START)?.due === '2026-11-27');
t('next week: Monday after', dueDateIn('next week', START)?.due === '2026-11-30');
t('a month day', dueDateIn('ship it by December 3rd', START)?.due === '2026-12-03');
t('a passed month day is next year', dueDateIn('by March 2', START)?.due === '2027-03-02');
t('day before month', dueDateIn('on 4 Dec', START)?.due === '2026-12-04');
t('the same weekday means next week', dueDateIn('by Wednesday', START)?.due === '2026-12-02');
t('no date: null', dueDateIn('soon-ish', START) === null);

const ticked = notes.actions.map((a) => (a.id === sam?.id ? { ...a, done: true } : a));
const again = keepDone(writeNotes(lines, people, START).actions, ticked);
t('ticks survive a rewrite', again.find((a) => a.id === sam?.id)?.done === true && again.filter((a) => a.done).length === 1);

const ok = checkEditedNotes({ summary: 'S', decisions: [{ id: 'd1', text: 'Ship' }], actions: [{ id: 'a1', text: 'Do it', ownerUserId: 'u2', due: '2026-12-04', done: true }] }, people);
t('edited notes: owner name comes from the meeting', typeof ok !== 'string' && ok.actions[0].owner === 'Sam Lee' && ok.actions[0].done, ok);
t('edited notes: unknown owner refused', typeof checkEditedNotes({ summary: '', decisions: [], actions: [{ id: 'a', text: 'x', ownerUserId: 'zz' }] }, people) === 'string');
t('edited notes: bad date refused', typeof checkEditedNotes({ summary: '', decisions: [], actions: [{ id: 'a', text: 'x', due: '2026-02-30' }] }, people) === 'string');
t('edited notes: duplicate ids refused', typeof checkEditedNotes({ summary: '', decisions: [{ id: 'a', text: 'x' }, { id: 'a', text: 'y' }], actions: [] }, people) === 'string');
t('edited notes: operators in ids refused', typeof checkEditedNotes({ summary: '', decisions: [{ id: '$ne', text: 'x' }], actions: [] }, people) === 'string');
t('edited notes: empty item refused', typeof checkEditedNotes({ summary: '', decisions: [{ id: 'a', text: '  ' }], actions: [] }, people) === 'string');
t('clock', clockOf(65_000) === '1:05' && clockOf(3_723_000) === '1:02:03');

const older = { id: 'm1', name: 'Weekly sync', startedAt: new Date('2026-11-01'), lines };
const newer = { id: 'm2', name: 'Launch review', startedAt: new Date('2026-11-20'), lines: [line('u1', 'Riya Shah', 'The launch moved because of the vendor.')] };
const res = searchMeetings([older, newer], 'vendor contract');
t('search: stop words dropped', queryTerms('what did we say about the vendor').join(',') === 'say,vendor');
t('search: only lines with every word (two-word query)', res.length === 1 && res[0].meetingId === 'm1' && res[0].hits.every((h) => /vendor/i.test(h.text) && /contract/i.test(h.text)), res);
t('search: phrase as typed ranks first', res[0]?.hits[0]?.lineId === 'l2', res[0]?.hits);
t('search: hit carries line time', res[0]?.hits[0]?.startMs === 20_000);
const launch = searchMeetings([older, newer], 'launch');
t('search: prefix matches and caps per meeting', launch.length === 2 && launch.every((m) => m.hits.length <= PER_MEETING), launch.map((m) => m.hits.length));
t('search: name of speaker matches', searchMeetings([older], 'Ana').length === 1);
t('search: nothing for an empty query', searchMeetings([older], '  ').length === 0);

process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nALL PASS\n');
process.exit(failed ? 1 : 0);
