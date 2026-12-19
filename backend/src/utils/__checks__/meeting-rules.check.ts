// Standalone check for the meeting transcript rules (utils/meetingRules.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/meeting-rules.check.ts
//
// Asserts: speaker attribution comes from the caller's seat (host's account name, a guest's seat
// name), never from anything the request says; opt-out refuses that person's chunks only and can be
// undone; pause/resume refuses chunks while paused and any chunk that overlaps a pause; an ended
// meeting takes nothing; chunk timing maps the browser's clock to the meeting's; a plain call
// (mtg-plain-call, notes off) takes nobody's chunk until notes are on, and its starting state is read safely.

import { chunkVerdict, chunkWindow, listsMeeting, notesOnAtStart, readNotesChoice, setOptOut, setPaused, speakerName, type MeetingGate } from '../meetingRules';

let failed = 0;
const t = (name: string, ok: boolean, got?: unknown): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${ok || got === undefined ? '' : ` -> ${JSON.stringify(got)}`}\n`);
};

const session = { userId: 'host1', crew: [{ userId: 'g1', name: 'Sam' }, { userId: 'g2', name: 'Ana' }] };
t('the host is named by their account', speakerName(session, 'Riya', 'host1') === 'Riya');
t('a guest is named by their seat', speakerName(session, 'Riya', 'g2') === 'Ana');
t('someone not seated is never given another name', speakerName(session, 'Riya', 'zz') === 'Guest');
t('a host with no name reads Host', speakerName(session, '', 'host1') === 'Host');

const live: MeetingGate = { status: 'live', paused: false, pauses: [], optedOut: [] };
t('a live meeting takes a chunk', chunkVerdict(live, 'g1', 0, 8000) === 'ok');

const out = { ...live, optedOut: setOptOut(live.optedOut, 'g1', true) };
t('opting out refuses that person', chunkVerdict(out, 'g1', 0, 8000) === 'opted-out');
t('opting out does not touch anyone else', chunkVerdict(out, 'g2', 0, 8000) === 'ok');
t('opting out twice lists once', setOptOut(out.optedOut, 'g1', true).length === 1);
t('opting back in takes them again', chunkVerdict({ ...out, optedOut: setOptOut(out.optedOut, 'g1', false) }, 'g1', 0, 8000) === 'ok');

const paused = setPaused(live, true, 10_000);
t('pause opens a pause at that moment', paused.paused && paused.pauses.length === 1 && paused.pauses[0].fromMs === 10_000 && paused.pauses[0].toMs === undefined);
t('while paused nothing is taken', chunkVerdict(paused, 'g1', 20_000, 28_000) === 'paused');
t('pausing again changes nothing', setPaused(paused, true, 12_000) === paused);
const resumed = setPaused(paused, false, 40_000);
t('resume closes the pause', !resumed.paused && resumed.pauses[0].toMs === 40_000);
t('after resume a new chunk is taken', chunkVerdict(resumed, 'g1', 41_000, 49_000) === 'ok');
t('a chunk before the pause is taken', chunkVerdict(resumed, 'g1', 1000, 9000) === 'ok');
t('a chunk that overlaps the pause is refused whole', chunkVerdict(resumed, 'g1', 6000, 14_000) === 'paused' && chunkVerdict(resumed, 'g1', 36_000, 44_000) === 'paused');
const twice = setPaused(setPaused(resumed, true, 60_000), false, 70_000);
t('a second pause and resume is kept separately', twice.pauses.length === 2 && twice.pauses[1].fromMs === 60_000 && twice.pauses[1].toMs === 70_000);
t('opt-out wins over pause in what the person is told', chunkVerdict({ ...paused, optedOut: ['g1'] }, 'g1', 0, 1000) === 'opted-out');
t('an ended meeting takes nothing', chunkVerdict({ ...live, status: 'ended' }, 'g1', 0, 8000) === 'ended');

const meetingStart = 1_000_000;
const w = chunkWindow({ start: 5_000_000, dur: 8000, sent: 5_008_500 }, 1_018_600, meetingStart);
t('a client clock hours off still lands in meeting time', w?.startMs === 10_100 && w.durationMs === 8000, w);
t('a too long chunk is refused', chunkWindow({ start: 0, dur: 60_000, sent: 60_000 }, 1, 0) === null);
t('a start after the send is refused', chunkWindow({ start: 10, dur: 8000, sent: 5 }, 1, 0) === null);
t('nonsense numbers are refused', chunkWindow({ start: Number.NaN, dur: 8000, sent: 1 }, 1, 0) === null);

// A plain call (mtg-plain-call): nothing is taken until notes are on; ended still wins.
const plain: MeetingGate = { ...live, notesOn: false };
t('a plain call takes no chunk', chunkVerdict(plain, 'host1', 0, 8000) === 'notes-off');
t('a plain call refuses even someone who opted in', chunkVerdict({ ...plain, optedOut: [] }, 'g1', 0, 8000) === 'notes-off');
t('an ended plain call says ended', chunkVerdict({ ...plain, status: 'ended' }, 'g1', 0, 8000) === 'ended');
t('notes turned on take chunks again', chunkVerdict({ ...plain, notesOn: true }, 'g1', 0, 8000) === 'ok');
t('a meeting from before the choice (unset) takes chunks', chunkVerdict(live, 'g1', 0, 8000) === 'ok');
t('opting out still wins once notes are on', chunkVerdict({ ...plain, notesOn: true, optedOut: ['g1'] }, 'g1', 0, 8000) === 'opted-out');
t('only on means notes from the start', readNotesChoice('on') === 'on');
t('a booking that says nothing is a plain call', readNotesChoice(undefined) === 'off');
t('anything else is a plain call', readNotesChoice('ON') === 'off' && readNotesChoice(true) === 'off' && readNotesChoice({ on: 1 }) === 'off');
t('a session marked off starts plain', notesOnAtStart({ meetingNotes: 'off' }) === false);
t('a session marked on starts with notes', notesOnAtStart({ meetingNotes: 'on' }) === true);
t('an older session (unset) keeps notes on', notesOnAtStart({}) === true && notesOnAtStart({ meetingNotes: null }) === true);
t('Meetings lists a notes meeting, recorded or not', listsMeeting({ notesOn: true }, false) && listsMeeting({ notesOn: true }, true));
t('Meetings lists an older meeting (notesOn unset)', listsMeeting({}, false));
t('Meetings lists a recorded plain call', listsMeeting({ notesOn: false }, true));
t('Meetings leaves out a plain call that kept nothing', !listsMeeting({ notesOn: false }, false));

process.stdout.write(`\n${failed ? `${failed} failed` : 'all passed'}\n`);
process.exit(failed ? 1 : 0);
