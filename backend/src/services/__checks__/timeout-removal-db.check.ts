/**
 * The reconnect-grace removal (services/SessionStateService.ts removeParticipantAfterTimeout, used by
 * socket/handlers/participantHandlers.ts) against a real Mongo. The bug it guards: a host's earlier socket
 * timed out while their new tab was joining; the timer read "disconnected", the rejoin landed, then the timer
 * marked the rejoined host left and told every tab "removed", which sent the host's new tab to Today.
 *
 * - still gone when the grace ends: removed once (a second timer changes nothing)
 * - a host who rejoined (connected, new socket) is never removed by the old timer
 * - a guest who rejoined into the waiting room (not 'connected') is never removed either
 *
 *   run:   npx tsx src/services/__checks__/timeout-removal-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI's server). Own database and own
 *          throwaway redis-server, both gone at the end.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import mongoose from 'mongoose';
import { checkDbUri, closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => { const port = (srv.address() as net.AddressInfo).port; srv.close(() => resolve(port)); });
  });
}

async function throwawayRedis(): Promise<ChildProcess> {
  if (spawnSync('redis-server', ['--version']).status !== 0) throw new Error('redis-server is not installed; this check never uses a shared Redis');
  const port = await freePort();
  const child = spawn('redis-server', ['--port', String(port), '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
  process.env.REDIS_HOST = '127.0.0.1';
  process.env.REDIS_PORT = String(port);
  for (let i = 0; i < 50; i++) {
    const up = await new Promise<boolean>((r) => { const s = net.connect(port, '127.0.0.1', () => { s.end(); r(true); }); s.on('error', () => r(false)); });
    if (up) return child;
    await pause(100);
  }
  throw new Error('throwaway redis did not start');
}

process.env.MONGODB_URI = checkDbUri('timeout-removal');
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.EMAIL_MODE = 'outbox';
process.env.LIVEKIT_WS_URL = 'ws://127.0.0.1:1';

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  await openCheckDb('timeout-removal');
  try {
    const { default: SessionStateService } = await import('../SessionStateService');
    const { default: Participant } = await import('../../models/Participant');
    await Participant.init();
    const sid = String(new mongoose.Types.ObjectId());
    const host = String(new mongoose.Types.ObjectId());
    const guest = String(new mongoose.Types.ObjectId());

    // Gone and not back: removed, once.
    const gone = await SessionStateService.addParticipant(sid, guest, { name: 'Gone', role: 'host', socketId: 's-gone' });
    await SessionStateService.handleDisconnect('s-gone');
    check(await SessionStateService.removeParticipantAfterTimeout(String(gone._id)), 'still gone at the end of the grace: removed');
    check((await Participant.findById(gone._id))?.status === 'left', 'and marked left');
    check(!(await SessionStateService.removeParticipantAfterTimeout(String(gone._id))), 'a second timer changes nothing');

    // The race: the old socket's timer has read "disconnected", then the host's new tab rejoins, then the timer writes.
    const h = await SessionStateService.addParticipant(sid, host, { name: 'Host', role: 'host', socketId: 's-old' });
    await SessionStateService.handleDisconnect('s-old');
    check((await Participant.findById(h._id))?.status === 'disconnected', 'the timer would read disconnected');
    const back = await SessionStateService.addParticipant(sid, host, { name: 'Host', role: 'host', socketId: 's-new' });
    check(String(back._id) === String(h._id), 'the rejoin reuses the same row');
    check(!(await SessionStateService.removeParticipantAfterTimeout(String(h._id))), 'a rejoined host is not removed by the old timer');
    const row = await Participant.findById(h._id);
    check(row?.status === 'connected' && row?.socketId === 's-new', 'the host stays connected on the new socket', { status: row?.status, socketId: row?.socketId });

    // A guest rejoins into the waiting room (not 'connected'): the old timer must not remove them either.
    const g2 = String(new mongoose.Types.ObjectId());
    const g = await SessionStateService.addParticipant(sid, g2, { name: 'Guest', role: 'guest', socketId: 'g-old' });
    await SessionStateService.handleDisconnect('g-old');
    await SessionStateService.addParticipant(sid, g2, { name: 'Guest', role: 'guest', socketId: 'g-new' });
    check(!(await SessionStateService.removeParticipantAfterTimeout(String(g._id))), 'a guest back in the waiting room is not removed');
    check((await Participant.findById(g._id))?.status === 'waiting_room', 'and stays in the waiting room');
  } finally {
    await closeCheckDb();
    redis.kill();
  }
  process.stdout.write(`timeout-removal-db: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { process.stdout.write(`timeout-removal-db crashed: ${(e as Error).stack}\n`); process.exit(1); });
