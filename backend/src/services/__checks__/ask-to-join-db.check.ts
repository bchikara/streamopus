/**
 * Ask to join and the studio waiting room (studio-ask-to-join) against a real
 * Mongo, through the real controllers with fake requests:
 *
 * - new studio sessions start with the waiting room on (off when asked, and
 *   for meetings unless asked); older sessions keep walking in
 * - studio waiting room: a guest by the link knocks and holds no seat; the
 *   producer link and the crew walk in; the host lets the guest in backstage
 *   as a guest; turning it off lets in link knocks only, never ask-knocks
 * - Ask to join: a signed-in stranger asks by the studio address and learns
 *   nothing about the session; the studio itself stays closed to them until
 *   let in; the host, co-hosts and producers see the ask; Let in seats them
 *   as a guest; Deny tells them and holds them off for the cooldown, then they
 *   may ask again; Cancel withdraws; a knock lapses after 10 minutes and when
 *   the session ends
 * - refused alike ('unavailable', no detail): unknown address, asking turned
 *   off, a locked meeting, removed by the host, a suspended host, a suspended
 *   asker, an ended session; a link guest identity is told to sign in
 * - limits: per person and per session address (middleware/askLimits.ts)
 *
 *   run:   npx tsx src/services/__checks__/ask-to-join-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI's server). Own database and its own throwaway redis-server.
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

process.env.MONGODB_URI = checkDbUri('ask-to-join');
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.EMAIL_MODE = 'outbox';

interface Answer { status: number; body: Record<string, unknown> }
type Handler = (req: Request, res: Response) => Promise<void>;

async function call(handler: Handler, i: { userId?: string; params?: Record<string, string>; body?: unknown }): Promise<Answer> {
  const out: Answer = { status: 200, body: {} };
  const res = {
    status(code: number) { out.status = code; return res; },
    json(body: Record<string, unknown>) { out.body = body; return res; },
    cookie() { return res; },
    clearCookie() { return res; },
    setHeader() { return res; },
    getHeader() { return undefined; },
    locals: {} as Record<string, unknown>,
  };
  const req = { params: i.params ?? {}, body: i.body ?? {}, headers: {}, cookies: {}, ip: '127.0.0.1', get: () => undefined, user: i.userId ? { userId: i.userId } : undefined };
  await handler(req as unknown as Request, res as unknown as Response);
  return out;
}

type SessionModel = typeof import('../../models/Session').default;
type UserModel = typeof import('../../models/User').default;
interface Kit {
  Session: SessionModel; User: UserModel;
  entry: typeof import('../../controllers/sessionEntryController');
  room: typeof import('../../controllers/meetingRoomController');
  ask: typeof import('../../controllers/askToJoinController');
  sessions: typeof import('../../controllers/sessionController');
  hostId: string;
  person: (name: string, provider?: string) => Promise<string>;
  mk: (name: string, kind: 'meeting' | 'show', waitingRoom?: boolean) => Promise<{ id: string; slug: string; shareToken: string }>;
}

const seatOf = async (k: Kit, sid: string, userId: string) => (await k.Session.findById(sid).lean())?.crew?.find((c) => String(c.userId) === userId);

/** New sessions: the waiting room's starting value, through the real createSession. */
async function startingValues(k: Kit): Promise<void> {
  const create = async (body: Record<string, unknown>) => call(k.sessions.createSession, { userId: k.hostId, body: { name: 'New', date: '2030-01-01', startTime: '10:00', endTime: '11:00', timezone: 'UTC', ...body } });
  const read = async (a: Answer) => (await k.Session.findById(String((a.body.session as { _id: unknown })?._id)).lean())?.meetingRoom?.waitingRoom;
  const show = await create({ kind: 'show' });
  check(show.status === 201 && (await read(show)) === true, 'a new studio starts with its waiting room on', show.body.message);
  check((await read(await create({ kind: 'show', waitingRoom: false }))) === false, 'a new studio asked without it starts off');
  check((await read(await create({ kind: 'meeting' }))) === false, 'a new meeting starts without one unless asked');
  check((await read(await create({ kind: 'meeting', waitingRoom: true }))) === true, 'a meeting asked with one has it');
  const old = await k.Session.create({ userId: k.hostId, name: 'Old', kind: 'show', date: new Date(), startTime: '10:00', endTime: '11:00', timezone: 'UTC', status: 'active', projectId: new mongoose.Types.ObjectId() });
  const walk = await call(k.entry.enterSession, { params: { token: old.shareToken }, body: { name: 'Old Guest' } });
  check(walk.status === 200 && walk.body.waiting === undefined, 'an older studio (no setting stored) still lets guests walk in', walk);
}

/** The studio waiting room for people arriving by the link. */
async function studioWaitingRoom(k: Kit): Promise<void> {
  const s = await k.mk('Studio', 'show', true);
  await k.Session.updateOne({ _id: s.id }, { $set: { producerToken: 'prod-link' } });
  const g = await call(k.entry.enterSession, { params: { token: s.shareToken }, body: { name: 'Link Guest' } });
  const gId = String((await k.User.findOne({ name: 'Link Guest' }))?._id);
  check(g.status === 202 && g.body.status === 'waiting', 'studio: a guest by the link knocks', g);
  check(!(await seatOf(k, s.id, gId)), 'studio: a waiting guest holds no seat');
  check((await call(k.sessions.getSession, { userId: gId, params: { id: s.id } })).status === 403, 'studio: a waiting guest cannot open the studio');
  const pId = await k.person('Pro Ducer');
  const p = await call(k.entry.enterSession, { userId: pId, params: { token: 'prod-link' }, body: {} });
  check(p.status === 200 && (await seatOf(k, s.id, pId))?.role === 'producer', 'studio: the producer link walks in', p);
  const view = await call(k.room.getMeetingRoom, { userId: pId, params: { id: s.id } });
  check(((view.body.waiting as Array<{ userId: string }>) ?? []).some((w) => w.userId === gId), 'studio: a producer sees who is waiting', view.body);
  const adm = await call(k.room.postAdmit, { userId: pId, params: { id: s.id }, body: { userIds: [gId] } });
  check(adm.status === 200 && (await seatOf(k, s.id, gId))?.role === 'guest', 'studio: let in, the guest is seated as a guest', adm);
  const re = await call(k.entry.enterSession, { userId: gId, params: { token: s.shareToken }, body: {} });
  check(re.status === 200, 'studio: the crew walk back in', re);

  // Turning the waiting room off: link knocks go in, an ask-knock still waits for a yes.
  await call(k.entry.enterSession, { params: { token: s.shareToken }, body: { name: 'Second Guest' } });
  const g2 = String((await k.User.findOne({ name: 'Second Guest' }))?._id);
  const asker = await k.person('Asking Stranger');
  await call(k.ask.postAsk, { userId: asker, params: { id: s.slug } });
  await call(k.room.patchMeetingRoom, { userId: k.hostId, params: { id: s.id }, body: { waitingRoom: false } });
  check(Boolean(await seatOf(k, s.id, g2)), 'studio: waiting room off lets in the link guests waiting');
  check(!(await seatOf(k, s.id, asker)), '...but never someone who asked from the address');
  check((await call(k.ask.getAsk, { userId: asker, params: { id: s.slug } })).body.status === 'waiting', '...who keeps waiting');
}

/** Ask to join: the stranger's side, the host's side, and what is never said. */
async function askFlow(k: Kit): Promise<void> {
  const s = await k.mk('Secret Show Name', 'show', false);
  const stranger = await k.person('Sam Stranger');
  check((await call(k.sessions.getSession, { userId: stranger, params: { id: s.slug } })).status === 403, 'ask: the studio is still closed to a stranger');
  const a = await call(k.ask.postAsk, { userId: stranger, params: { id: s.slug } });
  check(a.status === 202 && a.body.status === 'waiting', 'ask: a signed-in stranger asks by the address', a);
  const said = JSON.stringify(a.body);
  check(!said.includes(s.id) && !said.includes('Secret Show Name') && !said.includes(s.shareToken), 'ask: the answer names nothing of the session', a.body);
  check((await call(k.ask.postAsk, { userId: stranger, params: { id: s.slug } })).body.status === 'waiting', 'ask: asking again keeps their place');
  check((await call(k.sessions.getSession, { userId: stranger, params: { id: s.slug } })).status === 403, 'ask: still closed while waiting');
  const view = await call(k.room.getMeetingRoom, { userId: k.hostId, params: { id: s.id } });
  const w = (view.body.waiting as Array<{ userId: string; name: string; asked?: boolean }>) ?? [];
  check(w.length === 1 && w[0].userId === stranger && w[0].name === 'Sam Stranger' && w[0].asked === true, 'ask: the host sees the name and that they asked', view.body);
  const st = await call(k.ask.getAsk, { userId: stranger, params: { id: s.slug } });
  check(st.body.status === 'waiting' && Object.keys(st.body).every((x) => ['success', 'status', 'recording'].includes(x)), 'ask: their status says only their status', st.body);

  // Cancel, then ask again; Let in.
  check((await call(k.ask.deleteAsk, { userId: stranger, params: { id: s.slug } })).body.withdrawn === true, 'ask: Cancel withdraws');
  check((await call(k.ask.getAsk, { userId: stranger, params: { id: s.slug } })).body.status === 'none', 'ask: after Cancel they are not waiting');
  await call(k.ask.postAsk, { userId: stranger, params: { id: s.slug } });
  await call(k.room.postAdmit, { userId: k.hostId, params: { id: s.id }, body: { userIds: [stranger] } });
  check((await seatOf(k, s.id, stranger))?.role === 'guest', 'ask: Let in seats them as a guest');
  check((await call(k.ask.getAsk, { userId: stranger, params: { id: s.slug } })).body.status === 'admitted', 'ask: their page is told they are in');
  const open = await call(k.sessions.getSession, { userId: stranger, params: { id: s.slug } });
  check(open.status === 200 && open.body.role === 'guest', 'ask: let in, the studio opens to them as a guest', open.status);

  // Deny: told, held off, then free to ask again after the cooldown.
  const dee = await k.person('Dee Nied');
  await call(k.ask.postAsk, { userId: dee, params: { id: s.id } });
  check((await call(k.room.postDeny, { userId: k.hostId, params: { id: s.id }, body: { userId: dee } })).status === 200, 'ask: the host denies');
  check((await call(k.ask.getAsk, { userId: dee, params: { id: s.slug } })).body.status === 'denied', 'ask: denied, their page is told');
  const again = await call(k.ask.postAsk, { userId: dee, params: { id: s.slug } });
  check(again.status === 403 && again.body.status === 'denied', 'ask: denied, they cannot ask again for a while', again.body);
  const stored = await k.Session.findById(s.id).lean();
  check(!(stored?.lobbyDenied ?? []).some((x) => String(x) === dee), 'ask: an ask denial is not for good');
  await k.Session.updateOne({ _id: s.id, 'askDenied.userId': dee }, { $set: { 'askDenied.$.at': new Date(Date.now() - 31 * 60_000) } });
  check((await call(k.ask.postAsk, { userId: dee, params: { id: s.slug } })).body.status === 'waiting', 'ask: after the cooldown they may ask again');

  // A knock lapses after 10 minutes.
  await k.Session.updateOne({ _id: s.id, 'waiting.userId': dee }, { $set: { 'waiting.$.at': new Date(Date.now() - 11 * 60_000) } });
  check((await call(k.ask.getAsk, { userId: dee, params: { id: s.slug } })).body.status === 'none', 'ask: a 10-minute-old ask has lapsed');
  const hv = await call(k.room.getMeetingRoom, { userId: k.hostId, params: { id: s.id } });
  check(!((hv.body.waiting as Array<{ userId: string }>) ?? []).some((x) => x.userId === dee), 'ask: a lapsed ask leaves the host prompt');
  check((await call(k.ask.postAsk, { userId: dee, params: { id: s.slug } })).body.status === 'waiting', 'ask: after a lapse they may ask again');
  check((await call(k.room.postAdmit, { userId: dee, params: { id: s.id }, body: { all: true } })).status === 404, 'ask: someone waiting cannot let themselves in');
}

/** Every refusal reads the same and says nothing. */
async function refusals(k: Kit): Promise<void> {
  const s = await k.mk('Closed Show', 'show', false);
  const ask = async (userId: string, id = s.slug) => call(k.ask.postAsk, { userId, params: { id } });
  const unavailable = (a: Answer) => a.status === 403 && a.body.status === 'unavailable';
  const p = await k.person('Pat Person');
  check(unavailable(await ask(p, 'no-such-studio-xyz')), 'refused: an unknown address');
  check(unavailable(await ask(p, new mongoose.Types.ObjectId().toHexString())), 'refused: an unknown id, the same way');
  const guestId = await k.person('Link Identity', 'guest');
  const g = await ask(guestId);
  check(g.status === 403 && g.body.status === 'needs-account', 'refused: a link guest identity is told to sign in', g.body);
  const sus = await k.person('Sus Pended');
  await k.User.updateOne({ _id: sus }, { $set: { 'suspension.at': new Date() } });
  check(unavailable(await ask(sus)), 'refused: a suspended account cannot ask');
  const removed = await k.person('Re Moved');
  await k.Session.updateOne({ _id: s.id }, { $addToSet: { removed: new mongoose.Types.ObjectId(removed) } });
  check(unavailable(await ask(removed)), 'refused: someone the host removed');

  // Asking off: refused, and asks waiting end.
  const w = await k.person('Was Waiting');
  await ask(w);
  const off = await call(k.room.patchMeetingRoom, { userId: k.hostId, params: { id: s.id }, body: { askToJoin: false } });
  check(off.status === 200 && (off.body.room as { askToJoin: boolean }).askToJoin === false, 'the host turns asking off');
  check(unavailable(await ask(p)), 'refused: asking turned off');
  check((await call(k.ask.getAsk, { userId: w, params: { id: s.slug } })).body.status === 'none', 'asking off ends the asks waiting');
  await call(k.room.patchMeetingRoom, { userId: k.hostId, params: { id: s.id }, body: { askToJoin: true } });

  // A locked meeting, a suspended host, an ended session.
  const m = await k.mk('Locked meeting', 'meeting', false);
  await k.Session.updateOne({ _id: m.id }, { $set: { 'meetingRoom.locked': true } });
  check(unavailable(await ask(p, m.slug)), 'refused: a locked meeting');
  const { forgetSuspension } = await import('../trust/holds');
  await k.User.updateOne({ _id: k.hostId }, { $set: { 'suspension.at': new Date() } });
  forgetSuspension(k.hostId);
  check(unavailable(await ask(p)), 'refused: the host is suspended');
  await k.User.updateOne({ _id: k.hostId }, { $unset: { suspension: 1 } });
  forgetSuspension(k.hostId);
  const e = await k.person('End Waiter');
  check((await ask(e)).body.status === 'waiting', 'asking works again once the host is back');
  await k.Session.updateOne({ _id: s.id }, { $set: { status: 'ended' } });
  check((await call(k.ask.getAsk, { userId: e, params: { id: s.slug } })).body.status === 'none', 'the session ended: the knock is gone');
  const hv = await call(k.room.getMeetingRoom, { userId: k.hostId, params: { id: s.id } });
  check(((hv.body.waiting as unknown[]) ?? []).length === 0, 'the session ended: nobody is waiting');
  check(unavailable(await ask(p)), 'refused: an ended session');
}

/** Ask limits through a real express app and the throwaway Redis. */
async function limits(): Promise<void> {
  const express = (await import('express')).default;
  const { askUserLimiter, askSessionLimiter, ASKS_PER_USER, ASKS_PER_SESSION } = await import('../../middleware/askLimits');
  const app = express();
  app.use((req, _res, next) => { (req as unknown as { user: { userId: string } }).user = { userId: String(req.headers['x-user']) }; next(); });
  app.post('/s/:id/ask', askUserLimiter, askSessionLimiter, (_req, res) => { res.status(202).json({}); });
  const server = app.listen(0);
  const port = (server.address() as net.AddressInfo).port;
  const post = async (user: string, id: string) => (await fetch(`http://127.0.0.1:${port}/s/${id}/ask`, { method: 'POST', headers: { 'x-user': user } })).status;
  try {
    for (let n = 0; n < ASKS_PER_USER; n++) await post('u-one', `studio-${n}`);
    check((await post('u-one', 'studio-new')) === 429, 'limits: one person cannot ask on studio after studio');
    check((await post('u-two', 'studio-new')) === 202, 'limits: someone else is not held by it');
    for (let n = 0; n < ASKS_PER_SESSION; n++) await post(`crowd-${n}`, 'busy-studio');
    check((await post('late-one', 'busy-studio')) === 429, 'limits: one studio takes a bounded number of asks');
    check((await post('late-one', 'quiet-studio')) === 202, 'limits: other studios are not held by it');
  } finally {
    server.close();
  }
}

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  await openCheckDb('ask-to-join');
  try {
    const { default: Session } = await import('../../models/Session');
    const { default: User } = await import('../../models/User');
    const { ensureSlug } = await import('../sessionSlug');
    await Session.init();
    const host = await User.create({ name: 'Host', email: `host-${Date.now()}@example.test`, provider: 'local', emailVerified: true, password: 'Check-only-1' });
    let n = 0;
    const person = async (name: string, provider = 'local') => String((await User.create({ name, email: `p${n++}-${Date.now()}@example.test`, provider, emailVerified: true, ...(provider === 'local' ? { password: 'Check-only-1' } : {}) }))._id);
    const mk = async (name: string, kind: 'meeting' | 'show', waitingRoom = false) => {
      const s = await Session.create({ userId: host._id, name, kind, date: new Date(), startTime: '10:00', endTime: '11:00', timezone: 'UTC', status: 'active', projectId: new mongoose.Types.ObjectId(), meetingRoom: { locked: false, waitingRoom } });
      await ensureSlug(s);
      const fresh = await Session.findById(s._id).lean();
      return { id: String(s._id), slug: String(fresh?.slug), shareToken: String(fresh?.shareToken) };
    };
    const kit: Kit = {
      Session, User, hostId: String(host._id), person, mk,
      entry: await import('../../controllers/sessionEntryController'),
      room: await import('../../controllers/meetingRoomController'),
      ask: await import('../../controllers/askToJoinController'),
      sessions: await import('../../controllers/sessionController'),
    };
    await startingValues(kit);
    await studioWaitingRoom(kit);
    await askFlow(kit);
    await refusals(kit);
    await limits();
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
