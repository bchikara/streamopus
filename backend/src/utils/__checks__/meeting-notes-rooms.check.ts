// Standalone check: breakout rooms in a meeting's notes (utils/meetingNotesRooms.ts, services/meetingNotesAi.ts notesPrompt).
//
//   run (from backend/):  npx tsx src/utils/__checks__/meeting-notes-rooms.check.ts
//
// Asserts: rooms and their speakers in first-heard order; the summary sentence (once, and not for edited
// notes); each decision and action item carries the room of its line and nothing else does; the model's
// transcript marks room lines; a meeting without rooms is unchanged.

import { roomsOf, roomsSentence, withRooms } from '../meetingNotesRooms';
import { writeNotes, type NoteLine, type WrittenNotes } from '../meetingNotes';
import { notesPrompt } from '../../services/meetingNotesAi';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};

const line = (id: string, name: string, text: string, startMs: number, room?: string): NoteLine => ({ id, userId: `u-${name}`, name, text, startMs, ...(room ? { room } : {}) });
const lines: NoteLine[] = [
  line('l1', 'Host', 'Welcome everyone, we will split into two rooms now.', 0),
  line('l2', 'Ana', 'We decided to ship the onboarding change on Monday.', 60_000, 'Design'),
  line('l3', 'Ben', 'I will write the release notes by Friday.', 70_000, 'Design'),
  line('l4', 'Cara', 'I will check the billing numbers tomorrow.', 80_000, 'Ops'),
  line('l5', 'Ana', 'Agreed.', 90_000, 'Design'),
  line('l6', 'Host', 'Thanks all, back in the main room.', 200_000),
];

const rooms = roomsOf(lines);
t('rooms in first-heard order', rooms.map((r) => r.room).join() === 'Design,Ops');
t('speakers per room once, in order', rooms[0].people.join() === 'Ana,Ben' && rooms[1].people.join() === 'Cara');
t('the sentence names rooms and people', roomsSentence(lines) === 'Breakout rooms: Design (Ana, Ben); Ops (Cara).');
t('no rooms, no sentence', roomsSentence(lines.filter((l) => !l.room)) === '');

const people = [{ userId: 'u-Host', name: 'Host' }, { userId: 'u-Ana', name: 'Ana' }, { userId: 'u-Ben', name: 'Ben' }, { userId: 'u-Cara', name: 'Cara' }];
const raw = writeNotes(lines, people, new Date('2026-12-18T10:00:00Z'));
const tagged = withRooms(raw, lines, { summary: true });
const roomOf = (id: string | undefined) => lines.find((l) => l.id === id)?.room;
t('rule notes found action items', tagged.actions.length >= 2);
t('every item carries its line\'s room, or none', [...tagged.actions, ...tagged.decisions].every((x) => x.room === roomOf(x.lineId)));
t('an item from the Ops room says so', tagged.actions.some((a) => a.room === 'Ops' && /billing/.test(a.text)));
t('the summary ends with the rooms', tagged.summary.endsWith('Breakout rooms: Design (Ana, Ben); Ops (Cara).'));
t('applied twice, the sentence is there once', withRooms(tagged, lines, { summary: true }).summary.split('Breakout rooms:').length === 2);

const edited: WrittenNotes = { summary: 'My own words.', decisions: [{ id: 'd1', text: 'x', lineId: 'l2', room: 'Wrong' }], actions: [{ id: 'a1', text: 'y', lineId: 'l1', room: 'Stale', done: false }] };
const e = withRooms(edited, lines, { summary: false });
t('edited notes keep the summary as written', e.summary === 'My own words.');
t('a room sent by the client is replaced by the line\'s', e.decisions[0].room === 'Design');
t('a main-room item loses a stale room', !('room' in e.actions[0]));

const plain = lines.map((l) => ({ ...l, room: undefined }));
const p = withRooms(writeNotes(plain, people, new Date()), plain, { summary: true });
t('a meeting without rooms is unchanged', p.summary === writeNotes(plain, people, new Date()).summary && p.actions.every((a) => !('room' in a)));

const prompt = notesPrompt(lines, people);
t('the model sees the room of a breakout line', prompt.includes('(Design) Ana: We decided'));
t('main-room lines carry no room', prompt.includes('Host: Welcome') && !prompt.includes(') Host:'));

process.stdout.write(failed ? `${failed} FAILED\n` : 'ALL PASS\n');
process.exit(failed ? 1 : 0);
