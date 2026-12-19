// Standalone check for breakout rooms (utils/breakouts.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/breakouts.check.ts
//
// Asserts: room setup and naming; even split; manual moves; self-select caps; open refused while
// recording; the timer / bring-back state machine; token scoping (mayJoinRoom); permissions; views.

import {
  autoAssign, BREAKOUT_LIMITS, breakoutRoomName, bringBack, choiceCap, chooseRoom, countIn, createDraft, evenSplit, mayAct,
  awayIds, mayJoinRoom, movePerson, nextDeadline, openRooms, parseBreakoutRoomName, roomOf, roomOfPerson, setBroadcast, tick, updateDraft, viewFor, visitRoom,
  type BreakoutState, type Outcome,
} from '../breakouts';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};
const must = (o: Outcome): BreakoutState => { if (!o.ok) throw new Error(o.message); return o.state; };

const SID = 'a'.repeat(24);
const OTHER = 'f'.repeat(24);
const HOST = '1'.repeat(24);
const G = ['2', '3', '4', '5', '6'].map((c) => c.repeat(24));

// Naming
const name = breakoutRoomName(SID, 'r2');
t('room name derives from the session', name === `${SID}--breakout-r2`);
t('room name parses back', parseBreakoutRoomName(name)?.sessionId === SID && parseBreakoutRoomName(name)?.roomId === 'r2');
t('the main room is not a breakout', parseBreakoutRoomName(SID) === null);
t('a bad session id is refused', parseBreakoutRoomName('abc--breakout-r1') === null);
t('a bad room id is refused', parseBreakoutRoomName(`${SID}--breakout-r99`) === null);
t('trailing junk is refused', parseBreakoutRoomName(`${SID}--breakout-r1x`) === null);
t('non-string is refused', parseBreakoutRoomName(42) === null);

// Setup
const draft = must(createDraft(SID, ['Design', '', '  Ops\nteam  '], { minutes: 10 }));
t('blank names become Room N', draft.rooms[1].name === 'Room 2');
t('names are one line', draft.rooms[2].name === 'Ops team');
t('room ids r1..rN', draft.rooms.map((r) => r.id).join() === 'r1,r2,r3');
t('timer in ms', draft.durationMs === 600_000);
t('no rooms refused', !createDraft(SID, [], {}).ok);
t('too many rooms refused', !createDraft(SID, new Array(BREAKOUT_LIMITS.maxRooms + 1).fill('x'), {}).ok);
t('no timer when minutes missing', must(createDraft(SID, ['a'], {})).durationMs === null);
t('long names capped', must(createDraft(SID, ['x'.repeat(100)], {})).rooms[0].name.length === BREAKOUT_LIMITS.nameMax);

// Even split
const two = must(createDraft(SID, ['A', 'B'], {}));
const split = evenSplit(G, two.rooms);
const sizes = ['r1', 'r2'].map((r) => Object.values(split).filter((x) => x === r).length);
t('even split covers everyone', Object.keys(split).length === G.length);
t('even split sizes differ by at most one', Math.abs(sizes[0] - sizes[1]) <= 1);
const fourRooms = must(createDraft(SID, ['a', 'b', 'c', 'd'], {}));
const s4 = evenSplit(G, fourRooms.rooms);
const c4 = fourRooms.rooms.map((r) => Object.values(s4).filter((x) => x === r.id).length);
t('5 people in 4 rooms: 2,1,1,1', c4.join() === '2,1,1,1');
t('duplicates counted once', Object.keys(evenSplit([G[0], G[0]], two.rooms)).length === 1);
t('auto assign with no guests refused', !autoAssign(two, []).ok);
const assigned = must(autoAssign(two, G.slice(0, 4)));
t('auto assign 4 into 2 rooms: 2 and 2', countIn(assigned, 'r1') === 2 && countIn(assigned, 'r2') === 2);

// Manual moves
const moved = must(movePerson(assigned, G[0], 'r2'));
t('manual move changes the room', moved.assign[G[0]] === 'r2');
t('manual move to main removes the assignment', !(G[0] in must(movePerson(moved, G[0], null)).assign));
t('move to a missing room refused', !movePerson(assigned, G[0], 'r9').ok);
const reshaped = must(updateDraft(moved, ['A'], {}));
t('removing a room drops its assignments', Object.values(reshaped.assign).every((r) => r === 'r1'));

// Self-select caps
const choose = must(createDraft(SID, ['A', 'B'], { allowChoose: true }));
t('cap is an even share', choiceCap(choose, 5) === 3);
t('cap is at least one', choiceCap(choose, 0) === 1);
let c = choose;
c = must(chooseRoom(c, G[0], 'r1', 4));
c = must(chooseRoom(c, G[1], 'r1', 4));
t('a full room refuses', !chooseRoom(c, G[2], 'r1', 4).ok);
t('another room still takes them', chooseRoom(c, G[2], 'r2', 4).ok);
t('re-choosing your own room is fine', chooseRoom(c, G[0], 'r1', 4).ok);
t('choosing off refuses', !chooseRoom(two, G[0], 'r1', 4).ok);
t('a missing room refuses', !chooseRoom(c, G[3], 'r7', 4).ok);

// Open
t('open refused while recording', !openRooms(assigned, 0, true).ok);
t('open refused with nobody assigned and no choosing', !openRooms(two, 0, false).ok);
t('open with choosing and nobody assigned is fine', openRooms(choose, 0, false).ok);
const open = must(openRooms({ ...assigned, durationMs: 300_000 }, 1_000, false));
t('open sets the timer end', open.phase === 'open' && open.endsAt === 301_000);
t('open twice refused', !openRooms(open, 2_000, false).ok);
t('a draft cannot change once open', !updateDraft(open, ['A'], {}).ok);

// Timer / bring-back state machine
t('before the end nothing changes', !tick(open, 300_999).changed);
const timedOut = tick(open, 301_000);
t('timer end starts the 60 s countdown', timedOut.next?.phase === 'closing' && timedOut.next.closingEndsAt === 361_000);
t('countdown end closes the rooms', tick(timedOut.next, 361_000).next === null);
t('a long-missed timer closes at once', tick(open, 999_999).next === null);
const back = must(bringBack(open, 10_000));
t('bring back counts down 60 s', back.phase === 'closing' && back.closingEndsAt === 70_000);
t('bring back twice keeps the first countdown', must(bringBack(back, 20_000)).closingEndsAt === 70_000);
t('bring back on a draft refused', !bringBack(assigned, 0).ok);
t('deadline while open is the timer end', nextDeadline(open) === 301_000);
t('deadline while closing is the countdown end', nextDeadline(back) === 70_000);
t('no deadline without a timer', nextDeadline({ ...open, endsAt: null }) === null);
t('no timer: open stays open', !tick({ ...open, endsAt: null }, 9e12).changed);

// Where people are, and token scoping
const g0Room = open.assign[G[0]];
const otherRoom = g0Room === 'r1' ? 'r2' : 'r1';
t('a guest is in their assigned room', roomOf(open, G[0], 'guest') === g0Room);
t('a draft moves nobody', roomOf(assigned, G[0], 'guest') === null);
t('an unassigned guest stays in main', roomOf(open, G[4], 'guest') === null);
t('guest token only for their room', mayJoinRoom(open, G[0], 'guest', g0Room) && !mayJoinRoom(open, G[0], 'guest', otherRoom));
t('unassigned guest gets no breakout token', !mayJoinRoom(open, G[4], 'guest', 'r1'));
t('no token while a draft', !mayJoinRoom(assigned, G[0], 'guest', g0Room));
t('no token once closed', !mayJoinRoom(null, G[0], 'guest', g0Room));
t('no token without a role', !mayJoinRoom(open, G[0], null, g0Room));
t('crew may join any room', mayJoinRoom(open, HOST, 'host', 'r1') && mayJoinRoom(open, HOST, 'producer', 'r2'));
t('nobody gets a missing room', !mayJoinRoom(open, HOST, 'host', 'r5'));
t('during the countdown guests keep their room', mayJoinRoom(back, G[0], 'guest', g0Room));
const visit = must(visitRoom(open, HOST, 'r2'));
t('host visiting is in that room', roomOf(visit, HOST, 'host') === 'r2');
t('host back to main', roomOf(must(visitRoom(visit, HOST, null)), HOST, 'host') === null);
t('visit before open refused', !visitRoom(assigned, HOST, 'r1').ok);

// Broadcast
const b = must(setBroadcast(open, '  Five minutes left \n ', 'id1', 5));
t('broadcast trimmed to one line', b.broadcast?.text === 'Five minutes left');
t('empty broadcast refused', !setBroadcast(open, '   ', 'id2', 5).ok);
t('broadcast to a draft refused', !setBroadcast(assigned, 'hi', 'id3', 5).ok);
t('broadcast capped', must(setBroadcast(open, 'x'.repeat(999), 'id4', 5)).broadcast?.text.length === BREAKOUT_LIMITS.broadcastMax);

// Permissions
t('guest may sync', mayAct('guest', 'sync'));
t('guest may choose', mayAct('guest', 'choose'));
for (const a of ['setup', 'assign', 'move', 'open', 'visit', 'broadcast', 'bring-back', 'close'] as const) {
  t(`guest may not ${a}`, !mayAct('guest', a));
  t(`host may ${a}`, mayAct('host', a));
  t(`producer may ${a}`, mayAct('producer', a));
}
t('crew does not choose (they visit)', !mayAct('host', 'choose'));
t('no role may do nothing', !mayAct(null, 'sync'));

// Views
const ctx = { guests: G.map((userId) => ({ userId, name: 'x' })), mainLive: true };
const gv = viewFor(visit, G[0], 'guest', ctx);
t('a guest view has no assignment list', gv.crew === false && !('assign' in gv));
t('a guest view names their LiveKit room', gv.myLivekitRoom === breakoutRoomName(SID, g0Room));
t('a guest view lists their room people', gv.myRoomPeople.includes(G[0]));
const hv = viewFor(visit, HOST, 'host', ctx);
t('crew view has who is where and the live warning', hv.crew === true && hv.assign[G[0]] === g0Room && hv.mainLive);
t('the session in a view is never another one', hv.sessionId === SID && hv.sessionId !== OTHER);

// Meeting mode: who is away from the main room, and which room a person's words belong to.
t('a guest view lists who is away, not where', gv.away.includes(G[0]) && gv.away.includes(HOST) && !('assign' in gv));
t('nobody is away in a draft', awayIds(assigned).length === 0 && viewFor(assigned, G[0], 'guest', ctx).away.length === 0);
t('a guest in a room is attributed to it', roomOfPerson(visit, G[0])?.id === g0Room);
t('visiting crew are attributed to the room they visit', roomOfPerson(visit, HOST)?.id === 'r2' && roomOfPerson(visit, HOST)?.name === visit.rooms[1].name);
t('the main room is no room', roomOfPerson(visit, OTHER) === null && roomOfPerson(null, G[0]) === null);
t('a draft attributes nobody', roomOfPerson(assigned, G[0]) === null);

process.stdout.write(failed ? `${failed} FAILED\n` : 'ALL PASS\n');
process.exit(failed ? 1 : 0);
