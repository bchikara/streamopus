// Run: node --experimental-strip-types lib/studio/__checks__/breakouts.check.mjs
// Breakout views on the client: which LiveKit room to be in, the moving and countdown lines,
// who is where for the crew, choosing caps, broadcasts seen once; and the room switch store.
import {
  canChoose, clockText, closingLine, defaultRoomNames, freshBroadcast, movingLine, parseView, roomFull, targetRoom, timerLeft, whoIsWhere,
} from '../breakouts.ts';
import { inBreakout, liveKitRoomFor, setRoomTarget, subscribeRoomTarget } from '../../streaming/roomSwitch.ts';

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

console.log(fail ? `${fail} FAILED` : 'ALL PASS');
process.exit(fail ? 1 : 0);
