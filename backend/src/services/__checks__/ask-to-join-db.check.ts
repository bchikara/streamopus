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
 *   nothing about the session (no recording flag either); the studio itself
 *   stays closed to them until let in; the host, co-hosts and producers see
 *   the ask; Let in seats them as a guest; Deny tells them and holds them off
 *   for the cooldown, then they may ask again; Cancel withdraws; an ask
 *   expires after 10 minutes
 * - no existence oracle (security review 2026-12-20): an unknown address or
 *   id, asking off, an ended session, a locked meeting, removed by the host,
 *   a suspended host or asker all answer exactly like a real ask, in about the
 *   same time, read 'waiting', then 'expired'; a link guest identity is told
 *   to sign in; sessions from before the feature take no asks
 * - limits: distinct addresses per account a day (services/askToJoin.ts),
 *   per person and per session address (middleware/askLimits.ts)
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
  AskAttempt: typeof import('../../models/AskAttempt').AskAttempt;
  AskQuota: typeof import('../../models/AskQuota').AskQuota;
  hostId: string;
  person: (name: string, provider?: string) => Promise<string>;
  mk: (name: string, kind: 'meeting' | 'show', waitingRoom?: boolean, askToJoin?: boolean) => Promise<{ id: string; slug: string; shareToken: string }>;
}

const seatOf = async (k: Kit, sid: string, userId: string) => (await k.Session.findById(sid).lean())?.crew?.find((c) => String(c.userId) === userId);

/** New sessions: the waiting room's and Ask to join's starting values, through the real createSession. */
async function startingValues(k: Kit): Promise<void> {
  const create = async (body: Record<string, unknown>) => call(k.sessions.createSession, { userId: k.hostId, body: { name: 'New', date: '2030-01-01', startTime: '10:00', endTime: '11:00', timezone: 'UTC', ...body } });
  const room = async (a: Answer) => (await k.Session.findById(String((a.body.session as { _id: unknown })?._id)).lean())?.meetingRoom;
  const show = await create({ kind: 'show' });
  const shown = await room(show);
  check(show.status === 201 && shown?.waitingRoom === true, 'a new studio starts with its waiting room on', show.body.message);
  check(shown?.askToJoin === true, 'a new studio starts with Ask to join on');
  check((await room(await create({ kind: 'show', waitingRoom: false })))?.waitingRoom === false, 'a new studio asked without it starts off');
  check((await room(await create({ kind: 'meeting' })))?.waitingRoom === false, 'a new meeting starts without one unless asked');
  check((await room(await create({ kind: 'meeting', waitingRoom: true })))?.waitingRoom === true, 'a meeting asked with one has it');
  const old = await k.Session.create({ userId: k.hostId, name: 'Old', kind: 'show', date: new Date(), startTime: '10:00', endTime: '11:00', timezone: 'UTC', status: 'active', projectId: new mongoose.Types.ObjectId() });
  const walk = await call(k.entry.enterSession, { params: { token: old.shareToken }, body: { name: 'Old Guest' } });
  check(walk.status === 200 && walk.body.waiting === undefined, 'an older studio (no setting stored) still lets guests walk in', walk);
  // Security review 2026-12-20: a session from before the feature (askToJoin unset) takes no asks.
  const oldView = await call(k.room.getMeetingRoom, { userId: k.hostId, params: { id: String(old._id) } });
  check((oldView.body.room as { askToJoin?: boolean })?.askToJoin === false, 'an older session reads Ask to join as off');
  const p = await k.person('Old Asker');
  await call(k.ask.postAsk, { userId: p, params: { id: String(old._id) } });
  const oldList = await call(k.room.getMeetingRoom, { userId: k.hostId, params: { id: String(old._id) } });
  check(((oldList.body.waiting as unknown[]) ?? []).length === 0, 'an ask at an older session never reaches its host');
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
  const still = await call(k.room.getMeetingRoom, { userId: k.hostId, params: { id: s.id } });
  check(((still.body.waiting as Array<{ userId: string }>) ?? []).some((w) => w.userId === asker), '...whose ask stays with the host');
}

/** Pushes the person's noted ask (and any real knock) back past the 10-minute lapse. */
async function ageAsk(k: Kit, userId: string, ref: string, sid?: string): Promise<void> {
  const old = new Date(Date.now() - 11 * 60_000);
  await k.AskAttempt.updateOne({ userId: new mongoose.Types.ObjectId(userId), ref: ref.toLowerCase() }, { $set: { at: old } });
  if (sid) await k.Session.updateOne({ _id: sid, 'waiting.userId': new mongoose.Types.ObjectId(userId) }, { $set: { 'waiting.$.at': old } });
}

/** Ask to join: the stranger's side, the host's side, and what is never said. */
async function askFlow(k: Kit): Promise<void> {
  const s = await k.mk('Secret Show Name', 'show', false);
  await k.Session.updateOne({ _id: s.id }, { $set: { recordingActive: true } });
  const stranger = await k.person('Sam Stranger');
  check((await call(k.sessions.getSession, { userId: stranger, params: { id: s.slug } })).status === 403, 'ask: the studio is still closed to a stranger');
  const a = await call(k.ask.postAsk, { userId: stranger, params: { id: s.slug } });
  check(a.status === 202 && a.body.status === 'waiting', 'ask: a signed-in stranger asks by the address', a);
  const said = JSON.stringify(a.body);
  check(!said.includes(s.id) && !said.includes('Secret Show Name') && !said.includes(s.shareToken), 'ask: the answer names nothing of the session', a.body);
  check(!('recording' in a.body), 'ask: no recording flag before they are let in (the session is recording)', a.body);
  check((await call(k.ask.postAsk, { userId: stranger, params: { id: s.slug } })).body.status === 'waiting', 'ask: asking again keeps their place');
  check((await call(k.sessions.getSession, { userId: stranger, params: { id: s.slug } })).status === 403, 'ask: still closed while waiting');
  const view = await call(k.room.getMeetingRoom, { userId: k.hostId, params: { id: s.id } });
  const w = (view.body.waiting as Array<{ userId: string; name: string; asked?: boolean }>) ?? [];
  check(w.length === 1 && w[0].userId === stranger && w[0].name === 'Sam Stranger' && w[0].asked === true, 'ask: the host sees the name and that they asked', view.body);
  const st = await call(k.ask.getAsk, { userId: stranger, params: { id: s.slug } });
  check(JSON.stringify(st.body) === JSON.stringify({ success: true, status: 'waiting' }), 'ask: their status says only their status (no recording flag)', st.body);

  // Cancel, then ask again; Let in.
  const c = await call(k.ask.deleteAsk, { userId: stranger, params: { id: s.slug } });
  check(JSON.stringify(c.body) === JSON.stringify({ success: true, status: 'none' }), 'ask: Cancel answers the same whatever there was', c.body);
  check((await call(k.ask.getAsk, { userId: stranger, params: { id: s.slug } })).body.status === 'none', 'ask: after Cancel they are not waiting');
  check(!(((await call(k.room.getMeetingRoom, { userId: k.hostId, params: { id: s.id } })).body.waiting as Array<{ userId: string }>) ?? []).some((x) => x.userId === stranger), 'ask: Cancel takes them off the host prompt');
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
  check((await call(k.ask.getAsk, { userId: dee, params: { id: s.id } })).body.status === 'denied', 'ask: denied, their page is told');
  const again = await call(k.ask.postAsk, { userId: dee, params: { id: s.id } });
  check(again.body.status === 'denied', 'ask: denied, they cannot ask again for a while', again.body);
  const stored = await k.Session.findById(s.id).lean();
  check(!(stored?.lobbyDenied ?? []).some((x) => String(x) === dee), 'ask: an ask denial is not for good');
  await k.Session.updateOne({ _id: s.id, 'askDenied.userId': dee }, { $set: { 'askDenied.$.at': new Date(Date.now() - 31 * 60_000) } });
  check((await call(k.ask.postAsk, { userId: dee, params: { id: s.id } })).body.status === 'waiting', 'ask: after the cooldown they may ask again');

  // A real ask expires after 10 minutes, exactly as a made-up one does.
  await ageAsk(k, dee, s.id, s.id);
  check((await call(k.ask.getAsk, { userId: dee, params: { id: s.id } })).body.status === 'expired', 'ask: a 10-minute-old real ask reads expired');
  const hv = await call(k.room.getMeetingRoom, { userId: k.hostId, params: { id: s.id } });
  check(!((hv.body.waiting as Array<{ userId: string }>) ?? []).some((x) => x.userId === dee), 'ask: an expired ask leaves the host prompt');
  check((await call(k.ask.postAsk, { userId: dee, params: { id: s.id } })).body.status === 'waiting', 'ask: after expiry they may ask again');
  check((await call(k.room.postAdmit, { userId: dee, params: { id: s.id }, body: { all: true } })).status === 404, 'ask: someone waiting cannot let themselves in');
}

/**
 * No existence oracle: a real open session and every refusal answer the
 * asker identically, ask and status alike, until the 10 minutes run out.
 */
async function noOracle(k: Kit): Promise<void> {
  const s = await k.mk('Closed Show', 'show', false);
  const real = await k.person('Real Asker');
  const body = async (userId: string, id: string) => { const t = Date.now(); const a = await call(k.ask.postAsk, { userId, params: { id } }); return { a, ms: Date.now() - t }; };
  const r = await body(real, s.slug);
  const same = (x: Answer) => x.status === r.a.status && JSON.stringify(x.body) === JSON.stringify(r.a.body);
  check(r.a.status === 202 && r.a.body.status === 'waiting', 'oracle: a real ask waits');
  const cases: Array<[string, string, () => Promise<string>]> = [];
  const p = await k.person('Pat Person');
  cases.push(['an unknown address', 'no-such-studio-xyz', async () => p]);
  cases.push(['an unknown id', new mongoose.Types.ObjectId().toHexString(), async () => p]);
  const off = await k.mk('Asking Off', 'show', false, false);
  cases.push(['asking turned off', off.slug, async () => p]);
  const ended = await k.mk('Ended', 'show', false);
  await k.Session.updateOne({ _id: ended.id }, { $set: { status: 'ended' } });
  cases.push(['an ended session', ended.slug, async () => p]);
  const locked = await k.mk('Locked meeting', 'meeting', false);
  await k.Session.updateOne({ _id: locked.id }, { $set: { 'meetingRoom.locked': true } });
  cases.push(['a locked meeting', locked.slug, async () => p]);
  const removed = await k.person('Re Moved');
  await k.Session.updateOne({ _id: s.id }, { $addToSet: { removed: new mongoose.Types.ObjectId(removed) } });
  cases.push(['someone the host removed', s.slug, async () => removed]);
  const sus = await k.person('Sus Pended');
  await k.User.updateOne({ _id: sus }, { $set: { 'suspension.at': new Date() } });
  cases.push(['a suspended asker', s.slug, async () => sus]);
  for (const [what, ref, who] of cases) {
    const userId = await who();
    const f = await body(userId, ref);
    check(same(f.a), `oracle: ${what} answers exactly like a real ask`, f.a);
    check(Math.abs(f.ms - r.ms) < 250, `oracle: ${what} takes about as long`, { fake: f.ms, real: r.ms });
    const st = await call(k.ask.getAsk, { userId, params: { id: ref } });
    check(JSON.stringify(st.body) === JSON.stringify({ success: true, status: 'waiting' }), `oracle: ${what} then reads waiting`, st.body);
    await ageAsk(k, userId, ref);
    check((await call(k.ask.getAsk, { userId, params: { id: ref } })).body.status === 'expired', `oracle: ${what} expires after 10 minutes`);
  }
  check(!(((await call(k.room.getMeetingRoom, { userId: k.hostId, params: { id: s.id } })).body.waiting as Array<{ userId: string }>) ?? []).some((w) => w.userId === removed || w.userId === sus), 'oracle: refused asks never reach the host');
  const guestId = await k.person('Link Identity', 'guest');
  const g = await call(k.ask.postAsk, { userId: guestId, params: { id: s.slug } });
  check(g.status === 403 && g.body.status === 'needs-account', 'a link guest identity is told to sign in (about the asker, not the session)', g.body);

  // Asking off drops asks waiting from the host's list; the asker keeps reading waiting until expiry.
  const w = await k.person('Was Waiting');
  await call(k.ask.postAsk, { userId: w, params: { id: s.slug } });
  const offed = await call(k.room.patchMeetingRoom, { userId: k.hostId, params: { id: s.id }, body: { askToJoin: false } });
  check(offed.status === 200 && (offed.body.room as { askToJoin: boolean }).askToJoin === false, 'the host turns asking off');
  check(((await call(k.room.getMeetingRoom, { userId: k.hostId, params: { id: s.id } })).body.waiting as unknown[] ?? []).length === 0, 'asking off clears the asks from the host');
  check((await call(k.ask.getAsk, { userId: w, params: { id: s.slug } })).body.status === 'waiting', '...while the asker is told nothing new');
  await call(k.room.patchMeetingRoom, { userId: k.hostId, params: { id: s.id }, body: { askToJoin: true } });

  // A suspended host: asks look normal and never reach the list.
  const { forgetSuspension } = await import('../trust/holds');
  await k.User.updateOne({ _id: k.hostId }, { $set: { 'suspension.at': new Date() } });
  forgetSuspension(k.hostId);
  const h = await k.person('Host Gone');
  check(same((await body(h, s.slug)).a), 'oracle: a suspended host answers like a real ask');
  check(!(((await call(k.room.getMeetingRoom, { userId: k.hostId, params: { id: s.id } })).body.waiting as Array<{ userId: string }>) ?? []).some((x) => x.userId === h), '...and the ask goes nowhere');
  await k.User.updateOne({ _id: k.hostId }, { $unset: { suspension: 1 } });
  forgetSuspension(k.hostId);
}

/** At most ASK_REFS_PER_DAY distinct addresses a day per account; the same address again is fine. */
async function distinctCap(k: Kit): Promise<void> {
  const { ASK_REFS_PER_DAY } = await import('../askToJoin');
  const sweeper = await k.person('Sweeper');
  for (let n = 0; n < ASK_REFS_PER_DAY; n++) await call(k.ask.postAsk, { userId: sweeper, params: { id: `guess-${n}` } });
  const over = await call(k.ask.postAsk, { userId: sweeper, params: { id: 'guess-next' } });
  check(over.status === 429 && over.body.status === 'slow-down', 'cap: a new address past the day\'s distinct cap is refused', over.body);
  check((await call(k.ask.postAsk, { userId: sweeper, params: { id: 'guess-3' } })).body.status === 'waiting', 'cap: an address already asked today is still fine');
  check((await call(k.ask.postAsk, { userId: await k.person('Other'), params: { id: 'guess-next' } })).body.status === 'waiting', 'cap: another account is not held by it');
  // The next day: yesterday's count and noted asks are behind them.
  await k.AskQuota.updateMany({ userId: new mongoose.Types.ObjectId(sweeper) }, { $set: { day: '2000-01-01' } });
  await k.AskAttempt.updateMany({ userId: new mongoose.Types.ObjectId(sweeper) }, { $set: { firstAt: new Date(Date.now() - 25 * 60 * 60_000) } });
  check((await call(k.ask.postAsk, { userId: sweeper, params: { id: 'guess-next' } })).body.status === 'waiting', 'cap: a day later they may ask again');

  // Racing asks to new addresses never keep more than the cap (security review 2026-12-20).
  const racer = await k.person('Racer');
  const answers = await Promise.all(Array.from({ length: 40 }, (_, n) => call(k.ask.postAsk, { userId: racer, params: { id: `race-${n}` } })));
  const kept = await k.AskAttempt.countDocuments({ userId: new mongoose.Types.ObjectId(racer) });
  const allowed = answers.filter((a) => a.status === 202).length;
  check(kept <= ASK_REFS_PER_DAY, `cap: 40 asks at once keep at most ${ASK_REFS_PER_DAY} rows`, { kept });
  check(allowed === kept && answers.every((a) => a.status === 202 || a.status === 429), 'cap: every racing ask is either noted or refused', { allowed, kept });
  const counted = (await k.AskQuota.findOne({ userId: new mongoose.Types.ObjectId(racer) }).lean())?.n;
  check(counted === kept, 'cap: the day\'s counter matches the addresses kept', { counted, kept });

  // Racing asks to the SAME new address: one counter step, one row, every one waiting.
  const twin = await k.person('Twin Asker');
  const same = await Promise.all(Array.from({ length: 40 }, () => call(k.ask.postAsk, { userId: twin, params: { id: 'one-address' } })));
  const twinId = new mongoose.Types.ObjectId(twin);
  const rows = await k.AskAttempt.countDocuments({ userId: twinId });
  const n = (await k.AskQuota.findOne({ userId: twinId }).lean())?.n;
  check(rows === 1 && n === 1, 'cap: 40 asks at once to one new address take one counter step and one row', { rows, n });
  check(same.every((a) => a.status === 202 && a.body.status === 'waiting'), 'cap: every one of them is told it is waiting', same.map((a) => a.status));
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
    const mk = async (name: string, kind: 'meeting' | 'show', waitingRoom = false, askToJoin = true) => {
      const s = await Session.create({ userId: host._id, name, kind, date: new Date(), startTime: '10:00', endTime: '11:00', timezone: 'UTC', status: 'active', projectId: new mongoose.Types.ObjectId(), meetingRoom: { locked: false, waitingRoom, askToJoin } });
      await ensureSlug(s);
      const fresh = await Session.findById(s._id).lean();
      return { id: String(s._id), slug: String(fresh?.slug), shareToken: String(fresh?.shareToken) };
    };
    const kit: Kit = {
      Session, User, AskAttempt: (await import('../../models/AskAttempt')).AskAttempt, AskQuota: (await import('../../models/AskQuota')).AskQuota, hostId: String(host._id), person, mk,
      entry: await import('../../controllers/sessionEntryController'),
      room: await import('../../controllers/meetingRoomController'),
      ask: await import('../../controllers/askToJoinController'),
      sessions: await import('../../controllers/sessionController'),
    };
    await startingValues(kit);
    await studioWaitingRoom(kit);
    await askFlow(kit);
    await noOracle(kit);
    await distinctCap(kit);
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
