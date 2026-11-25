// Standalone check for handing an empty stage seat to a returning guest (utils/seatHandoff.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/seat-handoff.check.ts
//
// Needs nothing running.

import { handOver, staleSeatFor } from '../seatHandoff';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const crew = [
  { userId: 'old-sam', name: 'Sam', role: 'guest' },
  { userId: 'new-sam', name: ' sam ', role: 'guest' },
  { userId: 'ana', name: 'Ana', role: 'guest' },
  { userId: 'pat', name: 'Sam', role: 'producer' },
];
const stage = ['host', 'old-sam', 'ana'];

check(staleSeatFor('new-sam', crew, stage, new Set(['host', 'ana', 'new-sam'])) === 'old-sam', 'same name, old seat empty: offered');
check(staleSeatFor('new-sam', crew, stage, new Set(['host', 'ana', 'new-sam', 'old-sam'])) === null, 'old device still here: not offered');
check(staleSeatFor('new-sam', crew, ['host', 'ana'], new Set(['new-sam'])) === null, 'old account not on stage: not offered');
check(staleSeatFor('new-sam', crew, ['host', 'old-sam', 'new-sam'], new Set(['new-sam'])) === null, 'already on stage: not offered');
check(staleSeatFor('ana', crew, stage, new Set(['ana'])) === null, 'different name: not offered');
check(staleSeatFor('pat', crew, stage, new Set(['pat'])) === null, 'producers never take a guest seat');
const twins = [...crew, { userId: 'third-sam', name: 'Sam', role: 'guest' }];
check(staleSeatFor('new-sam', twins, [...stage, 'third-sam'], new Set(['new-sam'])) === null, 'two empty seats by that name: host decides by hand');

const seats = {
  stage: ['host', 'old-sam', 'ana'],
  order: ['ana', 'old-sam', 'host'],
  looks: [{ userId: 'old-sam', fit: 'fit', fx: 30, fy: 60 }, { userId: 'ana', fit: 'fill', fx: 50, fy: 50 }],
};
const next = handOver(seats, 'old-sam', 'new-sam');
check(JSON.stringify(next.stage) === JSON.stringify(['host', 'new-sam', 'ana']), 'stage keeps the place', next.stage);
check(JSON.stringify(next.order) === JSON.stringify(['ana', 'new-sam', 'host']), 'seat order keeps the place', next.order);
check(next.looks.some((l) => l.userId === 'new-sam' && l.fx === 30 && l.fit === 'fit') && !next.looks.some((l) => l.userId === 'old-sam'), 'framing moves with the seat', next.looks);
check(seats.stage.includes('old-sam'), 'input is not changed');

process.stdout.write(`seat-handoff: ${pass} passed, ${fail} failed\n`);
if (fail > 0) process.exit(1);
