/**
 * The idle close of an emptied studio (services/sessionIdle.ts closeIdleSession,
 * used by socket/handlers/sharedState.ts endIfStillEmpty and
 * services/hostPresence.ts graceOver) and the registration page's state
 * (services/webinarService.ts publicPage), against a real Mongo:
 *
 * - a host visit to a webinar booked days ahead, then idle: the session is
 *   back to scheduled and registration stays open
 * - the same visit with a rehearsal take only: still booked
 * - a real live show (a stream ran during the visit), then idle: ended, and
 *   registration says the event has happened
 * - a real take recorded during the visit: ended
 * - a session whose start has come: ended as before, even with nothing aired
 * - an 'ended' status left before this fix by a test visit days ahead keeps
 *   registration open; ended after going live closes it
 *
 *   run:   npx tsx src/services/__checks__/session-idle-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI's server, default localhost:27017).
 *          Uses its own database (utils/__checks__/checkDb) and starts its own
 *          throwaway redis-server on a free port (modules the session service
 *          loads connect to Redis); both are gone at the end.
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
const DAY = 86400000;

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

process.env.MONGODB_URI = checkDbUri('session-idle');
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.EMAIL_MODE = 'outbox';

const ymd = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  await openCheckDb('session-idle');
  try {
    const { default: Session } = await import('../../models/Session');
    const { default: Webinar } = await import('../../models/Webinar');
    const { Recording } = await import('../../models/Project');
    const { StreamRun } = await import('../../models/Usage');
    const { default: SessionStateService } = await import('../SessionStateService');
    const { closeIdleSession } = await import('../sessionIdle');
    const { publicPage } = await import('../webinarService');
    await Promise.all([Session.init(), Webinar.init(), StreamRun.init()]);

    const userId = new mongoose.Types.ObjectId();
    const booked = async (name: string, at: number) => {
      const s = await Session.create({ userId, name, date: new Date(`${ymd(at)}T00:00:00Z`), startTime: '15:00', endTime: '16:00', timezone: 'UTC', status: 'scheduled' });
      const w = await Webinar.create({ userId, sessionId: s._id, open: true });
      return { s, w };
    };
    // The host opens the studio: join-studio sets the session active and stamps the visit (startedAt).
    const visit = async (id: unknown) => { await SessionStateService.updateSessionStatus(String(id), 'active'); await pause(5); };
    const statusOf = async (id: unknown) => (await Session.findById(id).lean<{ status: string; startedAt?: Date }>());

    // 1. A test visit to a webinar five days ahead, then idle.
    const a = await booked('Webinar in five days', Date.now() + 5 * DAY);
    await visit(a.s._id);
    check((await closeIdleSession(String(a.s._id))) === 'kept-booked', 'test visit before the start keeps the booking');
    const aRow = await statusOf(a.s._id);
    check(aRow?.status === 'scheduled' && !aRow.startedAt, 'session back to scheduled, the visit stamp cleared', aRow);
    check((await publicPage(a.w.publicId))?.state === 'open', 'registration stays open after the test visit');

    // 2. A rehearsal take only.
    const b = await booked('Rehearsed ahead', Date.now() + 3 * DAY);
    await visit(b.s._id);
    await Session.updateOne({ _id: b.s._id }, { $set: { rehearsalTakeIds: ['take-rehearsal'] } });
    await Recording.collection.insertOne({ projectId: new mongoose.Types.ObjectId(), sessionId: b.s._id, tempRecordingId: 'take-rehearsal', name: 'Rehearsal', duration: 1, createdAt: new Date(), updatedAt: new Date() });
    check((await closeIdleSession(String(b.s._id))) === 'kept-booked', 'a rehearsal take alone keeps the booking');
    check((await publicPage(b.w.publicId))?.state === 'open', 'registration open after a rehearsal');

    // 3. A real live show during the visit, days before the booked start.
    const c = await booked('Went live early', Date.now() + 4 * DAY);
    await visit(c.s._id);
    await StreamRun.create({ egressId: `eg-${c.s._id}`, userId, sessionId: String(c.s._id), startedAt: new Date(), endedAt: new Date() });
    check((await closeIdleSession(String(c.s._id))) === 'ended', 'a visit that went live ends the session');
    check((await statusOf(c.s._id))?.status === 'ended', 'status ended after a real live show');
    check((await publicPage(c.w.publicId))?.state === 'ended', 'registration over after the real live show');

    // 4. A real take during the visit.
    const d = await booked('Recorded early', Date.now() + 2 * DAY);
    await visit(d.s._id);
    await Recording.collection.insertOne({ projectId: new mongoose.Types.ObjectId(), sessionId: d.s._id, tempRecordingId: 'take-real', name: 'Take 1', duration: 60, createdAt: new Date(), updatedAt: new Date() });
    check((await closeIdleSession(String(d.s._id))) === 'ended', 'a visit that recorded a take ends the session');

    // 5. A stream from an earlier visit does not count for this one.
    const e = await booked('Old stream, new visit', Date.now() + 6 * DAY);
    await StreamRun.create({ egressId: `eg-${e.s._id}`, userId, sessionId: String(e.s._id), startedAt: new Date(Date.now() - DAY), endedAt: new Date(Date.now() - DAY + 60000) });
    await visit(e.s._id);
    check((await closeIdleSession(String(e.s._id))) === 'kept-booked', 'only what aired during this visit ends the session');

    // 6. Start time has come: ended as before.
    const f = await booked('Due now', Date.now() - DAY);
    await visit(f.s._id);
    check((await closeIdleSession(String(f.s._id))) === 'ended', 'a session past its start ends on idle as before');

    // 7. An 'ended' left by a test visit before this fix; ended early after going live.
    const g = await booked('Idle-closed before the fix', Date.now() + 5 * DAY);
    await Session.updateOne({ _id: g.s._id }, { $set: { status: 'ended', endedAt: new Date() } });
    check((await publicPage(g.w.publicId))?.state === 'open', 'an idle-closed status before the start does not end registration');
    await StreamRun.create({ egressId: `eg-${g.s._id}`, userId, sessionId: String(g.s._id), startedAt: new Date(Date.now() - 3600000), endedAt: new Date() });
    check((await publicPage(g.w.publicId))?.state === 'ended', 'ended after really streaming ends registration');

    check((await closeIdleSession(String(new mongoose.Types.ObjectId()))) === 'gone', 'a deleted session is left alone');
  } finally {
    await closeCheckDb();
    redis.kill();
  }
  process.stdout.write(`session-idle-db: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((e: unknown) => { process.stdout.write(`FAIL threw: ${(e as Error).stack}\n`); process.exit(1); });
