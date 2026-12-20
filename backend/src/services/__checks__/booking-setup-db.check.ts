/**
 * Where a booked show streams (tracker ux-bulk-quick-wins; services/bookingSetup.ts,
 * controllers/sessionController.ts create and update), against a real Mongo:
 *
 * - a booking with one of the host's setups stores it as the session's setup
 *   (`live.setupId`, which the studio shows and Go live picks first)
 * - someone else's setup is refused (404), a malformed id 400, a meeting 400
 * - a booking without one has none; editing sets, changes and clears it
 * - once the show is live the booked setup no longer changes (409); other
 *   edits still save
 *
 *   run:   npx tsx src/services/__checks__/booking-setup-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI's server). Uses its own database
 *          (utils/__checks__/checkDb) and its own throwaway redis-server.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import mongoose from 'mongoose';
import type { Request, Response } from 'express';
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

process.env.MONGODB_URI = checkDbUri('booking-setup');
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.EMAIL_MODE = 'outbox';

type Out = { status: number; body: { success?: boolean; message?: string; session?: { _id: unknown; live?: { setupId?: unknown } } } };
type Handler = (req: Request, res: Response) => Promise<void>;

async function call(fn: Handler, userId: mongoose.Types.ObjectId, body: unknown, params: Record<string, string> = {}): Promise<Out> {
  const out: Out = { status: 200, body: {} };
  const res = {
    status(code: number) { out.status = code; return this; },
    json(b: Out['body']) { out.body = JSON.parse(JSON.stringify(b)) as Out['body']; return this; },
  } as unknown as Response;
  await fn({ body, params, user: { userId: String(userId) }, headers: {}, query: {} } as unknown as Request, res);
  return out;
}

const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  await openCheckDb('booking-setup');
  try {
    const { default: Session } = await import('../../models/Session');
    const { default: Setup } = await import('../../models/Setup');
    const { createSession, updateSession } = await import('../../controllers/sessionController');
    const { readSetupChoice } = await import('../bookingSetup');
    await Promise.all([Session.init(), Setup.init()]);

    check(readSetupChoice(undefined).kind === 'keep' && readSetupChoice('').kind === 'clear' && readSetupChoice(null).kind === 'clear', 'keep, clear');
    check(readSetupChoice('nope').kind === 'bad' && readSetupChoice(42).kind === 'bad' && readSetupChoice({ $ne: null }).kind === 'bad', 'anything but an id is refused');

    const host = new mongoose.Types.ObjectId();
    const other = new mongoose.Types.ObjectId();
    const mine = await Setup.create({ userId: host, name: 'YouTube show', scenes: [], destinations: [] });
    const mine2 = await Setup.create({ userId: host, name: 'Twitch show', scenes: [], destinations: [] });
    const theirs = await Setup.create({ userId: other, name: 'Not yours', scenes: [], destinations: [] });
    const base = { name: 'Ep 1', date: day(3), startTime: '15:00', endTime: '16:00', timezone: 'UTC' };
    const setupOf = async (id: unknown) => String((await Session.findById(id).lean<{ live?: { setupId?: unknown } }>())?.live?.setupId ?? '');

    const made = await call(createSession, host, { ...base, setupId: String(mine._id) });
    check(made.status === 201, 'booked with a setup', made);
    const id = String(made.body.session?._id);
    check(await setupOf(id) === String(mine._id), 'stored as the session setup');

    const stolen = await call(createSession, host, { ...base, setupId: String(theirs._id) });
    check(stolen.status === 404 && (await Session.countDocuments({ userId: host })) === 1, 'another person setup is refused and nothing is booked', stolen);
    const bad = await call(createSession, host, { ...base, setupId: 'drop table' });
    check(bad.status === 400, 'a malformed id is refused', bad);
    const meeting = await call(createSession, host, { ...base, kind: 'meeting', setupId: String(mine._id) });
    check(meeting.status === 400, 'a meeting does not take a setup', meeting);

    const plain = await call(createSession, host, base);
    const plainId = String(plain.body.session?._id);
    check(plain.status === 201 && await setupOf(plainId) === '', 'a booking without one has none');

    const set = await call(updateSession, host, { setupId: String(mine2._id) }, { id: plainId });
    check(set.status === 200 && await setupOf(plainId) === String(mine2._id), 'edit sets it', set);
    const keep = await call(updateSession, host, { name: 'Renamed' }, { id: plainId });
    check(keep.status === 200 && await setupOf(plainId) === String(mine2._id), 'an edit without it keeps it');
    const swapStolen = await call(updateSession, host, { setupId: String(theirs._id) }, { id: plainId });
    check(swapStolen.status === 404 && await setupOf(plainId) === String(mine2._id), 'edit to another person setup is refused');
    const clear = await call(updateSession, host, { setupId: '' }, { id: plainId });
    check(clear.status === 200 && await setupOf(plainId) === '', 'edit clears it', clear);

    await Session.updateOne({ _id: id }, { $set: { status: 'active' } });
    const live = await call(updateSession, host, { setupId: String(mine2._id) }, { id });
    check(live.status === 409 && await setupOf(id) === String(mine._id), 'a live show keeps its setup', live);
    const liveEdit = await call(updateSession, host, { description: 'Notes' }, { id });
    check(liveEdit.status === 200, 'other edits of a live show still save', liveEdit);

    const notOwner = await call(updateSession, other, { setupId: String(theirs._id) }, { id: plainId });
    check(notOwner.status === 403, 'only the booker edits it', notOwner);
  } finally {
    await closeCheckDb();
    redis.kill();
  }
  process.stdout.write(`booking-setup-db: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((e: unknown) => { process.stdout.write(`FAIL threw: ${(e as Error).stack}\n`); process.exit(1); });
