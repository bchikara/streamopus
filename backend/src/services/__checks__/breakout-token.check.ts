// Standalone check for breakout token scoping and the stored state machine (services/breakouts.ts).
//
//   run (from backend/):  npx tsx src/services/__checks__/breakout-token.check.ts
//
// Uses the in-memory studio store and a fake role lookup: no Mongo, Redis or LiveKit needed.
// Asserts: the main room still works for anyone on the session; a breakout token only for the
// assigned guest (never another room, never before open, never after close), crew any room;
// a stranger gets nothing; the stored state closes itself when the countdown ends; changes
// are refused without touching the state.

import { memoryStore, setStudioStoreForChecks } from '../studioStore';
import { breakoutsOpen, changeBreakouts, readBreakouts, tokenRoom, type RoleLookup } from '../breakouts';
import { autoAssign, breakoutRoomName, bringBack, createDraft, openRooms, BREAKOUT_LIMITS } from '../../utils/breakouts';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};

let clock = 1_000_000;
setStudioStoreForChecks(memoryStore(() => clock));

const SID = 'a'.repeat(24);
const HOST = '1'.repeat(24);
const PROD = '9'.repeat(24);
const ANA = '2'.repeat(24);
const SAM = '3'.repeat(24);
const STRANGER = '7'.repeat(24);
const roles: Record<string, 'host' | 'producer' | 'guest'> = { [HOST]: 'host', [PROD]: 'producer', [ANA]: 'guest', [SAM]: 'guest' };
const lookup: RoleLookup = async (sessionId, userId) => (sessionId === SID && userId && roles[userId] ? { role: roles[userId] } : null);

async function main(): Promise<void> {
  const r1 = breakoutRoomName(SID, 'r1');
  const r2 = breakoutRoomName(SID, 'r2');

  t('main room for a guest', (await tokenRoom(SID, ANA, lookup, clock))?.room === SID);
  t('main room refused to a stranger', (await tokenRoom(SID, STRANGER, lookup, clock)) === null);
  t('no breakout token before any rooms', (await tokenRoom(r1, ANA, lookup, clock)) === null);

  await changeBreakouts(SID, () => createDraft(SID, ['Design', 'Ops'], { minutes: 1 }));
  const assigned = await changeBreakouts(SID, (cur) => (cur ? autoAssign(cur, [ANA, SAM]) : { ok: false, message: 'none' }));
  t('assigned', assigned.ok && assigned.state?.assign[ANA] === 'r1' && assigned.state?.assign[SAM] === 'r2');
  t('no breakout token while a draft', (await tokenRoom(r1, ANA, lookup, clock)) === null);
  t('recording is not blocked by a draft', !(await breakoutsOpen(SID, clock)));

  const refused = await changeBreakouts(SID, (cur) => (cur ? openRooms(cur, clock, true) : { ok: false, message: 'none' }));
  t('open refused while recording', !refused.ok);
  t('a refusal leaves the draft as it was', (await readBreakouts(SID))?.phase === 'draft');

  await changeBreakouts(SID, (cur, now) => (cur ? openRooms(cur, now, false) : { ok: false, message: 'none' }), clock);
  t('recording blocked once open', await breakoutsOpen(SID, clock));
  t('Ana gets her own room', (await tokenRoom(r1, ANA, lookup, clock))?.room === r1);
  t('Ana cannot get Sam’s room', (await tokenRoom(r2, ANA, lookup, clock)) === null);
  t('Sam gets his room', (await tokenRoom(r2, SAM, lookup, clock))?.room === r2);
  t('host may visit any room', (await tokenRoom(r2, HOST, lookup, clock))?.room === r2);
  t('producer may visit any room', (await tokenRoom(r1, PROD, lookup, clock))?.role === 'producer');
  t('a stranger gets no breakout token', (await tokenRoom(r1, STRANGER, lookup, clock)) === null);
  t('a missing room is refused', (await tokenRoom(breakoutRoomName(SID, 'r3'), HOST, lookup, clock)) === null);
  t('another session’s breakout is refused', (await tokenRoom(breakoutRoomName('b'.repeat(24), 'r1'), ANA, lookup, clock)) === null);

  // Bring back: countdown, then the stored state closes itself on the next read.
  await changeBreakouts(SID, (cur, now) => (cur ? bringBack(cur, now) : { ok: false, message: 'none' }), clock);
  t('during the countdown Ana keeps her room', (await tokenRoom(r1, ANA, lookup, clock))?.room === r1);
  clock += BREAKOUT_LIMITS.closingMs;
  t('after the countdown the rooms are closed', (await readBreakouts(SID, clock)) === null);
  t('and no breakout token is given', (await tokenRoom(r1, ANA, lookup, clock)) === null);

  // The timer: open with 1 minute, then 1 minute + 60 s later everything is closed.
  await changeBreakouts(SID, () => createDraft(SID, ['A'], { minutes: 1, allowChoose: true }), clock);
  await changeBreakouts(SID, (cur, now) => (cur ? openRooms(cur, now, false) : { ok: false, message: 'none' }), clock);
  t('timer still running', (await readBreakouts(SID, clock + 59_000))?.phase === 'open');
  t('timer end counts down', (await readBreakouts(SID, clock + 60_000))?.phase === 'closing');
  t('countdown end closes', (await readBreakouts(SID, clock + 120_000)) === null);

  process.stdout.write(failed ? `${failed} FAILED\n` : 'ALL PASS\n');
  process.exit(failed ? 1 : 0);
}

main().catch((e: Error) => { process.stdout.write(`FAIL crashed: ${e.message}\n`); process.exit(1); });
