// Standalone check: who reads a breakout room's transcript lines (utils/meetingRoomLines.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/meeting-room-lines.check.ts

import { hidesAny, itemsFor, linesFor, mayRead, publicLine, pushTargets } from '../meetingRoomLines';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};

const main = { id: 'm1', text: 'hello' };
const a = { id: 'a1', roomId: 'r1', room: 'A', audience: ['ana', 'host'] };
const b = { id: 'b1', roomId: 'r2', room: 'B', audience: ['bea'] };
const broken = { id: 'x1', roomId: 'r2', room: 'B' };
const lines = [main, a, b, broken];

t('main-room lines are everyone\'s', mayRead(main, 'anyone', false));
t('a room line reaches its audience', mayRead(a, 'ana', false));
t('a room line never reaches another room', !mayRead(b, 'ana', false));
t('a room line without an audience reaches no guest', !mayRead(broken, 'ana', false) && !mayRead(broken, 'bea', false));
t('the crew read every line', lines.every((l) => mayRead(l, 'cohost', true)));
t('a guest in room A reads main and A only', linesFor(lines, 'ana', false).map((l) => l.id).join() === 'm1,a1');
t('a guest in the main room reads main only', linesFor(lines, 'ben', false).map((l) => l.id).join() === 'm1');
t('no line sent has an audience', linesFor(lines, 'cohost', true).every((l) => !('audience' in l)) && !('audience' in publicLine(a)));
t('publicLine keeps the room', publicLine(a).room === 'A');

const items = [{ id: 'd1', lineId: 'a1' }, { id: 'd2', lineId: 'b1' }, { id: 'd3', lineId: 'm1' }, { id: 'd4' }];
t('note items from other rooms are left out', itemsFor(items, lines, 'ana', false).map((x) => x.id).join() === 'd1,d3,d4');
t('the crew keep every item', itemsFor(items, lines, 'cohost', true).length === 4);
t('hidesAny for a guest outside a room', hidesAny(lines, 'ben', false) && !hidesAny(lines, 'cohost', true) && !hidesAny([main], 'ben', false));

t('a main-room line goes to the studio room', pushTargets('S', main).join() === 'studio:S');
const targets = pushTargets('S', { ...a, audience: ['ana', 'ana', 'host'] });
t('a room line goes to its people (once each) and the crew room only', targets.join() === 'user:ana,user:host,studio:S:control');
t('never to the whole studio', !pushTargets('S', b).includes('studio:S'));

process.stdout.write(failed ? `${failed} FAILED\n` : 'ALL PASS\n');
process.exit(failed ? 1 : 0);
