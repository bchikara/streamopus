// Run: node --experimental-strip-types lib/studio/__checks__/breakouts.check.mjs
// Breakout views on the client: which LiveKit room to be in, the moving and countdown lines,
// who is where for the crew, choosing caps, broadcasts seen once; and the room switch store.
import {
  awayFromMain, canChoose, clockText, closingLine, defaultRoomNames, freshBroadcast, linesForRoom, movingLine, parseView, peopleHere, roomFull, targetRoom, timerLeft, whoIsWhere, withoutAway,
} from '../breakouts.ts';
import { inBreakout, liveKitRoomFor, setRoomTarget, subscribeRoomTarget } from '../../streaming/roomSwitch.ts';
import { breakoutAwayOf, setBreakoutAway, subscribeBreakoutAway } from '../breakoutAway.ts';
import { groupTurns, toTxt } from '../../meeting/files.ts';

let fail = 0;
const t = (name, got, want) => { if (got !== want) { fail++; console.log('FAIL', name, 'got', got); } else console.log('ok  ', name); };

const SID = 'a'.repeat(24);
const base = {
  sessionId: SID, phase: 'open', allowChoose: true, cap: 2, endsAt: 100_000, closingEndsAt: null, broadcast: null,
  rooms: [{ id: 'r1', name: 'Design', count: 2 }, { id: 'r2', name: 'Ops', count: 1 }],
  myRoomId: 'r1', myLivekitRoom: `${SID}--breakout-r1`, myRoomPeople: ['g1', 'g2'], crew: false,
};

t('a view parses', parseView(base)?.phase, 'open');
t('null is no rooms', parseView(null), null);
t('a bad phase is refused', parseView({ ...base, phase: 'weird' }), null);
t('target is the breakout room', targetRoom(base, SID), `${SID}--breakout-r1`);
t('no view: the main room', targetRoom(null, SID), SID);
t('moving line names the room', movingLine(base), 'Moving you to Design');
t('moving back line', movingLine({ ...base, myRoomId: null, myLivekitRoom: null }), 'Moving you back to the main room');
t('clock text', clockText(65_000), '1:05');
t('clock never negative', clockText(-5), '0:00');
t('timer left', timerLeft(base, 40_000), 60_000);
t('no timer left while closing', timerLeft({ ...base, phase: 'closing' }, 0), null);
t('countdown line', closingLine({ ...base, phase: 'closing', closingEndsAt: 60_000 }, 1_000), 'Everyone returns to the main room in 0:59');
t('no countdown line while open', closingLine(base, 0), null);
t('a guest can choose', canChoose(base), true);
t('not while closing', canChoose({ ...base, phase: 'closing' }), false);
t('crew never choose', canChoose({ ...base, crew: true }), false);
t('a room at the cap is full', roomFull({ ...base, myRoomId: 'r2' }, base.rooms[0]), true);
t('your own room is never full to you', roomFull(base, base.rooms[0]), false);
t('a room with space is not full', roomFull(base, base.rooms[1]), false);

const crew = { ...base, crew: true, guests: [{ userId: 'g1', name: 'Ana' }, { userId: 'g2', name: 'Sam' }, { userId: 'g3', name: 'Lee' }], assign: { g1: 'r1', g2: 'r2' } };
const groups = whoIsWhere(crew);
t('main room first', groups[0].name, 'Main room');
t('unassigned guests in main', groups[0].people.map((p) => p.name).join(), 'Lee');
t('Design has Ana', groups[1].people.map((p) => p.name).join(), 'Ana');
t('Ops has Sam', groups[2].people.map((p) => p.name).join(), 'Sam');

const withB = { ...base, broadcast: { id: 'b1', text: 'Five minutes left', at: 1 } };
t('a new broadcast shows', freshBroadcast(withB, new Set())?.text, 'Five minutes left');
t('a seen broadcast does not', freshBroadcast(withB, new Set(['b1'])), null);
t('default names', defaultRoomNames(3).join(), 'Room 1,Room 2,Room 3');
t('default names capped at 20', defaultRoomNames(99).length, 20);

let calls = 0;
const off = subscribeRoomTarget(() => { calls++; });
t('starts in the main room', liveKitRoomFor(SID), SID);
t('not in a breakout', inBreakout(SID), false);
t('setting a breakout changes', setRoomTarget(SID, `${SID}--breakout-r1`), true);
t('join uses the breakout', liveKitRoomFor(SID), `${SID}--breakout-r1`);
t('another session still uses its own room', liveKitRoomFor('b'.repeat(24)), 'b'.repeat(24));
t('in a breakout', inBreakout(SID), true);
t('same target is no change', setRoomTarget(SID, `${SID}--breakout-r1`), false);
t('back to main', setRoomTarget(SID, null), true);
t('main again', liveKitRoomFor(SID), SID);
t('listeners told twice', calls, 2);
off();

// The host's main room: people away in breakouts read "In <Room>" and lose their stage tile.
const away = awayFromMain({ ...crew, visiting: { p1: 'r2' } });
t('an assigned guest is away in Design', away.get('g1'), 'Design');
t('a visiting producer is away in Ops', away.get('p1'), 'Ops');
t('an unassigned guest is in the main room', away.has('g3'), false);
t('a draft moves nobody', awayFromMain({ ...crew, phase: 'draft' }).size, 0);
t('a guest view lists nobody', awayFromMain({ ...base, assign: { g1: 'r1' } }).size, 0);
t('a room that is gone is not a place', awayFromMain({ ...crew, assign: { g1: 'gone' } }).size, 0);
t('no rooms: nobody away', awayFromMain(null).size, 0);
const stage = new Map([['g1', { name: 'Ana' }], ['g3', { name: 'Lee' }]]);
const here = withoutAway(stage, away);
t('away guests leave the main stage', [...here.keys()].join(), 'g3');
t('nobody away keeps the same map', withoutAway(stage, new Map()), stage);
t('nobody on stage away keeps the same map', withoutAway(new Map([['g3', {}]]), away).size, 1);

let awayCalls = 0;
const offAway = subscribeBreakoutAway(() => { awayCalls++; });
t('nobody away at first', breakoutAwayOf(SID).size, 0);
setBreakoutAway(SID, away);
t('published away reads back', breakoutAwayOf(SID).get('g1'), 'Design');
t('another session sees nobody away', breakoutAwayOf('b'.repeat(24)).size, 0);
setBreakoutAway(SID, new Map(away));
t('the same people again is no change', awayCalls, 1);
setBreakoutAway(SID, new Map());
t('rooms closed: nobody away', breakoutAwayOf(SID).size, 0);
t('listeners told on each change', awayCalls, 2);
offAway();

// Meeting mode: the gallery shows who is in your room, the transcript the lines of your room.
const crowd = new Map([['me', 1], ['g1', 2], ['g2', 3], ['g3', 4], ['h', 5]]);
const inRoom = { ...base, myRoomPeople: ['me', 'g1'], away: ['me', 'g1', 'g3'] };
t('in a room the gallery is that room', [...peopleHere(crowd, inRoom).keys()].join(), 'me,g1');
const inMain = { ...base, myRoomId: null, myLivekitRoom: null, myRoomPeople: [], away: ['g1', 'g3'] };
t('in the main room people away are left out', [...peopleHere(crowd, inMain).keys()].join(), 'me,g2,h');
t('a draft filters nobody', peopleHere(crowd, { ...inMain, phase: 'draft' }), crowd);
t('no rooms filters nobody', peopleHere(crowd, null), crowd);
t('nobody away: same map', peopleHere(crowd, { ...inMain, away: [] }), crowd);
const lines = [
  { id: 'a', userId: 'u1', name: 'Ana', startMs: 0, endMs: 1, text: 'main' },
  { id: 'b', userId: 'u1', name: 'Ana', startMs: 2, endMs: 3, text: 'design', roomId: 'r1', room: 'Design' },
  { id: 'c', userId: 'u2', name: 'Ben', startMs: 4, endMs: 5, text: 'ops', roomId: 'r2', room: 'Ops' },
];
t('in a room: that room\'s lines', linesForRoom(lines, inRoom).map((l) => l.id).join(), 'b');
t('in the main room: main-room lines', linesForRoom(lines, inMain).map((l) => l.id).join(), 'a');
t('rooms closed: every line', linesForRoom(lines, null), lines);
const turns = groupTurns(lines);
t('a turn never spans two rooms', turns.length, 3);
t('a turn says its room', turns[1].room, 'Design');
t('a main-room turn has no room', turns[0].room, undefined);
t('the text export says the room', toTxt('T', lines).includes('Ana  0:00  (Design)\ndesign'), true);

console.log(fail ? `${fail} FAILED` : 'ALL PASS');
process.exit(fail ? 1 : 0);
