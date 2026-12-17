/**
 * A large meeting's lock and waiting room against a real Mongo, through the
 * real controllers (controllers/sessionEntryController.ts enterSession,
 * controllers/meetingRoomController.ts, controllers/livekitController.ts
 * generateToken) with fake requests:
 *
 * - waiting room on: a guest opening the link knocks (202), holds no seat, and
 *   is refused the session, the LiveKit token and the room's state; they see
 *   only their own status
 * - a guest (even seated) cannot change the room, admit or deny (403); a
 *   stranger gets 404
 * - the host admits: they are seated, get a token, see "admitted"
 * - denied: told so, cannot knock again, never seated
 * - locked: someone new is refused before any guest identity is made, while
 *   someone already seated still gets back in
 * - turning the waiting room off admits everyone still waiting
 * - a show is never gated by these switches
 *
 *   run:   npx tsx src/services/__checks__/meeting-lobby-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI's server, default localhost:27017).
 *          Own database (utils/__checks__/checkDb) and its own throwaway redis-server.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import mongoose from 'mongoose';
import type { Request, Response } from 'express';
import { checkDbUri, closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; process.stdout.write(`ok   ${name}\n`); return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.listen(0, () => { const port = (srv.address() as net.AddressInfo).port; srv.close(() => resolve(port)); });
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

process.env.MONGODB_URI = checkDbUri('meeting-lobby');
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.EMAIL_MODE = 'outbox';

interface Answer { status: number; body: Record<string, unknown> }
type Handler = (req: Request, res: Response) => Promise<void>;

/** Runs a controller with a fake request; the answer is what it sent. */
async function call(handler: Handler, i: { userId?: string; params?: Record<string, string>; body?: unknown }): Promise<Answer> {
  const out: Answer = { status: 200, body: {} };
  const res = {
    status(code: number) { out.status = code; return res; },
    json(body: Record<string, unknown>) { out.body = body; return res; },
    cookie() { return res; },
    clearCookie() { return res; },
    setHeader() { return res; },
    getHeader() { return undefined; },
  };
  const req = { params: i.params ?? {}, body: i.body ?? {}, headers: {}, cookies: {}, ip: '127.0.0.1', get: () => undefined, user: i.userId ? { userId: i.userId } : undefined };
  await handler(req as unknown as Request, res as unknown as Response);
  return out;
}

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  await openCheckDb('meeting-lobby');
  try {
    const { default: Session } = await import('../../models/Session');
    const { default: User } = await import('../../models/User');
    const entry = await import('../../controllers/sessionEntryController');
    const room = await import('../../controllers/meetingRoomController');
    const { generateToken } = await import('../../controllers/livekitController');
    const { getSession } = await import('../../controllers/sessionController');
    await Session.init();

    const host = await User.create({ name: 'Host', email: `host-${Date.now()}@example.test`, provider: 'local', emailVerified: true, password: 'Check-only-1' });
    const hostId = String(host._id);
    const mk = (name: string, kind: 'meeting' | 'show') => Session.create({ userId: host._id, name, kind, date: new Date(), startTime: '10:00', endTime: '11:00', timezone: 'UTC', status: 'active', projectId: new mongoose.Types.ObjectId() });
    const m = await mk('Big meeting', 'meeting');
    const sid = String(m._id);
    const enter = (name: string, userId?: string) => call(entry.enterSession, { userId, params: { token: m.shareToken }, body: { name } });
    const seatOf = async (userId: string) => (await Session.findById(sid).lean())?.crew?.find((c) => String(c.userId) === userId);

    // Open meeting: an early guest is seated at once.
    const early = await enter('Early Guest');
    const earlyId = String((await User.findOne({ name: 'Early Guest' }))?._id);
    check(early.status === 200 && Boolean(await seatOf(earlyId)), 'open meeting seats a guest at once', early);

    // Waiting room on (host); a guest may not change it, a stranger is not told it exists.
    check((await call(room.patchMeetingRoom, { userId: earlyId, params: { id: sid }, body: { waitingRoom: true } })).status === 403, 'a guest cannot turn on the waiting room');
    check((await call(room.patchMeetingRoom, { userId: String(new mongoose.Types.ObjectId()), params: { id: sid }, body: { waitingRoom: true } })).status === 404, 'a stranger gets 404');
    check((await call(room.patchMeetingRoom, { userId: hostId, params: { id: sid }, body: { waitingRoom: true, role: 'x' } })).status === 400, 'unknown room settings are refused');
    const on = await call(room.patchMeetingRoom, { userId: hostId, params: { id: sid }, body: { waitingRoom: true } });
    check(on.status === 200 && (on.body.room as { waitingRoom: boolean }).waitingRoom === true, 'the host turns on the waiting room', on);

    // A knock: no seat, refused everywhere a seat is needed.
    const k = await enter('Knocker');
    const kId = String((await User.findOne({ name: 'Knocker' }))?._id);
    check(k.status === 202 && k.body.waiting === true && k.body.status === 'waiting', 'a new guest knocks', k);
    check(!(await seatOf(kId)), 'a knocker holds no seat');
    check((await call(generateToken, { userId: kId, body: { roomName: sid, name: 'Knocker' } })).status === 403, 'a knocker gets no LiveKit token');
    check([403, 404].includes((await call(getSession, { userId: kId, params: { id: sid } })).status), 'a knocker cannot open the studio');
    check((await call(room.getMeetingRoom, { userId: kId, params: { id: sid } })).status === 404, 'a knocker cannot read the room');
    check((await call(room.postAdmit, { userId: kId, params: { id: sid }, body: { all: true } })).status === 404, 'a knocker cannot admit themselves');
    check((await call(room.getKnock, { userId: kId, params: { id: sid } })).body.status === 'waiting', 'the knocker sees they are waiting');
    const again = await enter('Knocker again', kId);
    check(again.status === 202 && !(await seatOf(kId)), 'knocking again keeps them waiting, still no seat', again);

    // Seated guests cannot admit; the host sees the list.
    check((await call(room.postAdmit, { userId: earlyId, params: { id: sid }, body: { all: true } })).status === 403, 'a seated guest cannot admit');
    const hostView = await call(room.getMeetingRoom, { userId: hostId, params: { id: sid } });
    const waiting = hostView.body.waiting as Array<{ userId: string; name: string }>;
    check(waiting?.length === 1 && waiting[0].userId === kId && waiting[0].name === 'Knocker', 'the host sees who is waiting', hostView.body);
    const guestView = await call(room.getMeetingRoom, { userId: earlyId, params: { id: sid } });
    check(guestView.status === 200 && guestView.body.waiting === undefined, 'a guest sees the room but not the waiting list');

    // Admit.
    const adm = await call(room.postAdmit, { userId: hostId, params: { id: sid }, body: { userIds: [kId] } });
    check(adm.status === 200 && (adm.body.admitted as string[]).join() === kId, 'the host admits the knocker', adm);
    check((await seatOf(kId))?.role === 'guest', 'admitted: seated as a guest');
    check((await call(generateToken, { userId: kId, body: { roomName: sid, name: 'Knocker' } })).status === 200, 'admitted: gets a LiveKit token');
    check((await call(room.getKnock, { userId: kId, params: { id: sid } })).body.status === 'admitted', 'admitted: their page is told');
    check(((await call(room.postAdmit, { userId: hostId, params: { id: sid }, body: { userIds: [kId] } })).body.admitted as string[]).length === 0, 'admitting twice seats nobody twice');

    // Deny.
    await enter('Turned Away');
    const tId = String((await User.findOne({ name: 'Turned Away' }))?._id);
    check((await call(room.postDeny, { userId: earlyId, params: { id: sid }, body: { userId: tId } })).status === 403, 'a guest cannot deny');
    check((await call(room.postDeny, { userId: hostId, params: { id: sid }, body: { userId: tId } })).status === 200, 'the host denies');
    check((await call(room.getKnock, { userId: tId, params: { id: sid } })).body.status === 'denied', 'denied: their page is told');
    const back = await enter('Turned Away', tId);
    check(back.body.status === 'denied' && !(await seatOf(tId)), 'denied: knocking again does not help', back);
    check(((await call(room.postAdmit, { userId: hostId, params: { id: sid }, body: { all: true } })).body.admitted as string[]).length === 0, 'admit all skips the denied');

    // Lock.
    await call(room.patchMeetingRoom, { userId: hostId, params: { id: sid }, body: { locked: true } });
    const guestsBefore = await User.countDocuments({ provider: 'guest' });
    const locked = await enter('Late Comer');
    check(locked.status === 423 && locked.body.locked === true, 'locked: someone new is refused', locked);
    check((await User.countDocuments({ provider: 'guest' })) === guestsBefore, 'locked: no guest identity was made');
    check((await enter('Early Guest', earlyId)).status === 200, 'locked: someone seated still gets back in');

    // Waiting room off admits everyone waiting.
    await call(room.patchMeetingRoom, { userId: hostId, params: { id: sid }, body: { locked: false } });
    await enter('Waiter One');
    await enter('Waiter Two');
    const ids = await Promise.all(['Waiter One', 'Waiter Two'].map(async (n) => String((await User.findOne({ name: n }))?._id)));
    await call(room.patchMeetingRoom, { userId: hostId, params: { id: sid }, body: { waitingRoom: false } });
    check(Boolean((await seatOf(ids[0])) && (await seatOf(ids[1]))), 'turning the waiting room off seats everyone waiting');
    check(!(await seatOf(tId)), '...but never the denied');

    // A show ignores the switches (and its room controls are 404).
    const show = await mk('A show', 'show');
    await Session.updateOne({ _id: show._id }, { $set: { meetingRoom: { locked: true, waitingRoom: true } } });
    const s1 = await call(entry.enterSession, { params: { token: show.shareToken }, body: { name: 'Show Guest' } });
    check(s1.status === 200 && s1.body.waiting === undefined, 'a show is never gated', s1);
    check((await call(room.patchMeetingRoom, { userId: hostId, params: { id: String(show._id) }, body: { locked: false } })).status === 404, 'a show has no meeting room');
  } finally {
    await closeCheckDb();
    redis.kill();
  }
  process.stdout.write(`\n${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((error: unknown) => {
  process.stdout.write(`FAIL crashed: ${(error as Error).stack}\n`);
  process.exit(1);
});
