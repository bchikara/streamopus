/**
 * The stream chat against a real Mongo and a real Redis:
 *  - saving: a batch that arrives during a take is written with the take's
 *    id and its place on the take's clock (pauses cut), a re-sent batch is
 *    not written twice, chat before the take is not kept, hide and
 *    moderation are written to the saved copy;
 *  - the take's chat through the REST handlers (Library, editor): read with
 *    the workspace's blocked words masked, CSV and JSON export, delete
 *    (editors only; another account gets 404); blocked words PUT for owners;
 *  - the watch page chat: the Stream chat chip is connected only for a
 *    session whose watch page chat is on; a line posted on the watch page
 *    joins the hub (read back when the panel opens, or live), is saved with
 *    the take once, and a hide on either side hides the stored line too;
 *  - the lease: two instances' pollers on one session, one wins and polls,
 *    the other never does; when the leader stops renewing the other takes
 *    over after the TTL.
 *
 *   run:   npx tsx src/services/streamChat/__checks__/stream-chat-db.check.ts
 *   needs: a mongod (CHECK_MONGO_URI's server, default localhost:27017; a
 *          database of its own, dropped at the end) and redis-server installed: it starts its own
 *          throwaway redis-server on a free port and never touches another Redis.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import mongoose from 'mongoose';
import { checkDbUri, closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';
import Redis from 'ioredis';
import type { Request, Response } from 'express';

process.env.MONGODB_URI = checkDbUri('stream-chat');
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
// The view-only audience feed is turned on for the watch page step (never contacted).
process.env.AUDIENCE_RTMP_URL = 'rtmp://audience.invalid/live';
process.env.AUDIENCE_HLS_URL = 'https://audience.invalid/hls';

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

/** Its own redis-server: REDIS_HOST/PORT point there before any app module loads. */
async function throwawayRedis(): Promise<{ child: ChildProcess; port: number }> {
  if (spawnSync('redis-server', ['--version']).status !== 0) throw new Error('redis-server is not installed; this check never uses a shared Redis');
  const port = await freePort();
  const child = spawn('redis-server', ['--port', String(port), '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
  process.env.REDIS_HOST = '127.0.0.1';
  process.env.REDIS_PORT = String(port);
  for (let i = 0; i < 50; i++) {
    if (await new Promise<boolean>((r) => { const s = net.connect(port, '127.0.0.1', () => { s.end(); r(true); }); s.on('error', () => r(false)); })) break;
    await pause(100);
  }
  return { child, port };
}

const oid = () => new mongoose.Types.ObjectId();
type Id = mongoose.Types.ObjectId;

interface Fake { status: number; body: unknown; headers: Record<string, string>; sent: string }
function call(handler: (req: Request, res: Response) => Promise<void>, req: { params: Record<string, string>; query?: Record<string, string>; body?: unknown; userId: string; method?: string }): Promise<Fake> {
  const out: Fake = { status: 200, body: null, headers: {}, sent: '' };
  const res = {
    status(n: number) { out.status = n; return res; },
    json(b: unknown) { out.body = b; return res; },
    setHeader(k: string, v: string) { out.headers[k.toLowerCase()] = v; return res; },
    type(t: string) { out.headers['content-type'] = t; return res; },
    send(s: string) { out.sent = s; return res; },
  };
  return handler({ params: req.params, query: req.query ?? {}, body: req.body, method: req.method ?? 'GET', user: { userId: req.userId } } as unknown as Request, res as unknown as Response).then(() => out);
}

async function savingStep(session: Id, host: Id, rec: Id, made: { ids: Id[] }): Promise<void> {
  const Session = (await import('../../../models/Session')).default;
  const { StreamChatMessage } = await import('../../../models/StreamChatMessage');
  const { mongoSink, takeClockOf } = await import('../persist');
  const start = Date.now() - 60_000;
  await Session.collection.insertOne({
    _id: session, userId: host, title: 'Chat check', shareToken: `chat-${String(oid())}`, recordingActive: true, activeRecordingId: 'take-chat-1',
    recordingStartTime: new Date(start), recordingPauses: [{ from: new Date(start + 10_000), to: new Date(start + 20_000) }], createdAt: new Date(), updatedAt: new Date(),
  });
  made.ids.push(session);
  const clock = await takeClockOf(String(session));
  check(clock?.takeId === 'take-chat-1', 'reads the take recording now', clock);
  const m = (id: string, at: number, extra: Record<string, unknown> = {}) => ({ id, platform: 'youtube' as const, author: 'Viewer', text: `msg ${id}`, masked: `msg ${id}`, at, badges: ['Member'], hidden: false, authorId: 'UCsecret', externalId: 'ext-secret', ...extra });
  const batch = [m('before', start - 5_000), m('a', start + 5_000), m('b', start + 30_000, { highlight: { kind: 'superchat', label: 'Super Chat $5.00', amount: 5, currency: 'USD' } }), m('c', start + 40_000, { text: 'shit spoiler', masked: 'shit spoiler' })];
  const n = await mongoSink.save(String(session), batch);
  check(n === 3, 'three messages saved, the one from before the take is not', n);
  const again = await mongoSink.save(String(session), batch);
  check(again === 0 && (await StreamChatMessage.countDocuments({ sessionId: session })) === 3, 'a re-sent batch is not written twice', again);
  const b = await StreamChatMessage.findOne({ sessionId: session, mid: 'b' }).lean<Record<string, unknown>>();
  check(b?.takeMs === 20_000, 'take time has the pause cut out', b?.takeMs);
  check(b?.takeId === 'take-chat-1' && String(b?.userId) === String(host), 'saved with the take and the host', b);
  check((b?.highlight as { label?: string } | undefined)?.label === 'Super Chat $5.00', 'highlight saved');
  check(!JSON.stringify(b).includes('secret'), 'no platform user or message id saved');
  check(Boolean(b?.purgeAt), 'has its retention date (STREAM_CHAT_KEEP_DAYS)');
  await mongoSink.mark(String(session), 'a', { hidden: true });
  await mongoSink.mark(String(session), 'c', { removed: 'ban' });
  const a = await StreamChatMessage.findOne({ sessionId: session, mid: 'a' }).lean<{ hidden?: boolean }>();
  const c = await StreamChatMessage.findOne({ sessionId: session, mid: 'c' }).lean<{ removed?: string }>();
  check(a?.hidden === true && c?.removed === 'ban', 'hide and ban written to the saved copy', { a, c });
  void rec;
}

async function restStep(session: Id, host: Id, rec: Id, made: { ids: Id[] }): Promise<void> {
  const { Project, Recording } = await import('../../../models/Project');
  const User = (await import('../../../models/User')).default;
  const { Workspace } = await import('../../../models/Workspace');
  const { personalWorkspace } = await import('../../workspaceAccess');
  const C = await import('../../../controllers/takeChatController');
  await User.collection.insertOne({ _id: host, email: `chat-host-${String(host)}@example.test`, name: 'Host', createdAt: new Date(), updatedAt: new Date() });
  const stranger = oid();
  await User.collection.insertOne({ _id: stranger, email: `chat-other-${String(stranger)}@example.test`, name: 'Other', createdAt: new Date(), updatedAt: new Date() });
  made.ids.push(host, stranger);
  const ws = await personalWorkspace(String(host));
  made.ids.push(ws._id as Id);
  const project = oid();
  await Project.collection.insertOne({ _id: project, userId: host, name: 'Chat show', recordings: [rec], createdAt: new Date(), updatedAt: new Date() });
  await Recording.collection.insertOne({ _id: rec, projectId: project, sessionId: session, tempRecordingId: 'take-chat-1', name: 'Take "1"', createdAt: new Date(), updatedAt: new Date() });
  made.ids.push(project, rec);

  const put = await call(C.putChatWords, { params: { id: String(ws._id) }, body: { useDefaults: false, words: ['spoiler'] }, userId: String(host), method: 'PUT' });
  check(put.status === 200, 'owner sets blocked words', put.body);
  const strangerPut = await call(C.putChatWords, { params: { id: String(ws._id) }, body: { words: [] }, userId: String(stranger), method: 'PUT' });
  check(strangerPut.status === 404, 'another account cannot see or change them', strangerPut.status);
  const stored = await Workspace.findById(ws._id).lean<{ settings?: { chatWords?: unknown } }>();
  check(JSON.stringify(stored?.settings?.chatWords) === JSON.stringify({ useDefaults: false, words: ['spoiler'] }), 'stored on the workspace', stored?.settings);

  const got = await call(C.getTakeChat, { params: { id: String(rec) }, userId: String(host) });
  const msgs = (got.body as { messages?: Array<{ id: string; takeMs: number; masked: string; text: string }> }).messages ?? [];
  check(got.status === 200 && msgs.map((x) => x.id).join() === 'a,b,c', 'Library reads the take chat in take order', got.body);
  const c = msgs.find((x) => x.id === 'c');
  check(c?.masked === 'shit s******' && c?.text === 'shit spoiler', 'masked with the workspace list (starting list off)', c);
  const no = await call(C.getTakeChat, { params: { id: String(rec) }, userId: String(stranger) });
  check(no.status === 404, 'another account gets 404', no.status);

  const csv = await call(C.exportTakeChat, { params: { id: String(rec) }, query: { format: 'csv' }, userId: String(host) });
  const lines = csv.sent.replace(/^﻿/, '').trim().split('\r\n');
  check(lines.length === 4 && lines[0].startsWith('take_time,'), 'CSV export: header and three rows', lines);
  check(/attachment; filename="Take 1 chat\.csv"/.test(csv.headers['content-disposition'] ?? ''), 'CSV download name is safe', csv.headers);
  const json = await call(C.exportTakeChat, { params: { id: String(rec) }, query: { format: 'json' }, userId: String(host) });
  const parsed = JSON.parse(json.sent) as { messages: Array<{ id: string; removed?: string }> };
  check(parsed.messages.length === 3 && parsed.messages.find((x) => x.id === 'c')?.removed === 'ban', 'JSON export with what the crew did', parsed);

  const del = await call(C.deleteTakeChatRoute, { params: { id: String(rec) }, userId: String(stranger), method: 'DELETE' });
  check(del.status === 404, 'another account cannot delete it', del.status);
  const ok = await call(C.deleteTakeChatRoute, { params: { id: String(rec) }, userId: String(host), method: 'DELETE' });
  check((ok.body as { deleted?: number }).deleted === 3, 'owner deletes the take chat', ok.body);
  const after = await call(C.getTakeChat, { params: { id: String(rec) }, userId: String(host) });
  check(((after.body as { messages?: unknown[] }).messages ?? []).length === 0, 'nothing left after delete');
}

/** Two instances, each with its own Redis connection, run the lease heartbeat for one session; only the holder polls. */
async function leaseStep(port: number): Promise<void> {
  const { redisLeaseStore, leadKey } = await import('../lease');
  const a = new Redis({ host: '127.0.0.1', port });
  const b = new Redis({ host: '127.0.0.1', port });
  const storeA = redisLeaseStore(a);
  const storeB = redisLeaseStore(b);
  const key = leadKey('lease-check');
  const TTL = 600;
  const polls = { A: 0, B: 0 };
  const round = async (who: 'A' | 'B', store: typeof storeA) => { if (await store.claim(key, `instance-${who}`, TTL)) polls[who]++; };
  const both = await Promise.all([storeA.claim(key, 'instance-A', TTL), storeB.claim(key, 'instance-B', TTL)]);
  check(both.filter(Boolean).length === 1, 'two instances claim at once: exactly one wins', both);
  const winner: 'A' | 'B' = both[0] ? 'A' : 'B';
  for (let i = 0; i < 5; i++) { await Promise.all([round('A', storeA), round('B', storeB)]); await pause(100); }
  check(polls[winner] === 5 && polls[winner === 'A' ? 'B' : 'A'] === 0, 'only the leader polls, every round (renewal keeps it)', polls);
  const ttl = await a.pttl(key);
  check(ttl > 0 && ttl <= TTL, 'the lease has a TTL', ttl);
  // The leader dies (stops renewing): after the TTL the other takes over.
  await pause(TTL + 150);
  const loser = winner === 'A' ? storeB : storeA;
  const loserName = winner === 'A' ? 'instance-B' : 'instance-A';
  check(await loser.claim(key, loserName, TTL), 'after the TTL the other instance takes over');
  const old = winner === 'A' ? storeA : storeB;
  check(!(await old.claim(key, `instance-${winner}`, TTL)), 'the old leader does not get it back while the new one holds it');
  await old.release(key, `instance-${winner}`);
  check((await a.get(key)) === loserName, 'release by a non-holder does nothing');
  await loser.release(key, loserName);
  check((await a.exists(key)) === 0, 'the holder releases');
  a.disconnect();
  b.disconnect();
}

async function watchPageStep(session: Id, host: Id, made: { ids: Id[] }): Promise<void> {
  const Webinar = (await import('../../../models/Webinar')).default;
  const AudienceMessage = (await import('../../../models/AudienceMessage')).default;
  const Registrant = (await import('../../../models/Registrant')).default;
  const { cueWiring, cueBacklog, hideOnWatchPage } = await import('../cueBridge');
  const { cueAdapter } = await import('../platformDesigns');
  const { postChat, chatHistory } = await import('../../audience/attendees');
  const { mongoSink } = await import('../persist');
  const { StreamChatMessage } = await import('../../../models/StreamChatMessage');
  const reg = await import('../registry');

  check((await cueWiring(String(oid()))) === 'no-watch-page', 'no webinar: the watch page chip is not connected');
  const w = await Webinar.create({ userId: host, sessionId: session, audience: { enabled: true, capacity: 100, chat: false } });
  check((await cueWiring(String(session))) === 'chat-off', 'watch page chat off: not connected');
  await Webinar.updateOne({ _id: w._id }, { $set: { 'audience.chat': true } });
  check((await cueWiring(String(session))) === 'wired', 'watch page chat on: connected');

  const rid = oid();
  await Registrant.collection.insertOne({ _id: rid, webinarId: w._id, sessionId: session, userId: host, email: 'viewer@example.test', name: 'Viewer Vi', consentAt: new Date(), consentText: 'x', nonce: `n-${String(rid)}`, createdAt: new Date(), updatedAt: new Date() });
  const r = { _id: rid, webinarId: w._id, sessionId: session, userId: host, name: 'Viewer Vi' };
  const early = await postChat(r as never, 'hello before the panel');
  check(early.ok, 'a watch page line is stored');
  const back = await cueBacklog(String(session));
  check(back.length === 1 && back[0].chat.platform === 'cue' && back[0].chat.externalId === (early.ok ? early.line.id : ''), 'read back for a hub that opens later', back);

  reg.setStreamChatDepsForChecks({
    build: async (id) => [cueAdapter(await cueWiring(id))], sink: mongoSink, cueBacklog, cueHidden: hideOnWatchPage,
    masker: async () => (t: string) => t.replace(/pineapple/gi, '*********'),
  });
  const emit = () => undefined;
  const snap = await reg.watchStreamChat(emit, String(session), 'sock-db');
  check(snap.statuses.find((x) => x.platform === 'cue')?.state === 'connected', 'the chip says connected for a wired session');
  check(snap.messages.some((m) => m.platform === 'cue' && m.author === 'Viewer Vi'), 'the earlier line is in Stream chat', snap.messages);
  const live = await postChat(r as never, 'pineapple on stream please');
  if (live.ok) await reg.sendCueEvent(emit, String(session), { type: 'line', line: live.line });
  await pause(800);
  const hubMsg = reg.hubOf(String(session))?.snapshot().messages.find((m) => live.ok && m.externalId === live.line.id);
  check(hubMsg?.masked === '********* on stream please', 'blocked words mask the watch page line', hubMsg);
  const rows = await StreamChatMessage.find({ sessionId: session, platform: 'cue' }).lean<Array<{ mid: string; text: string }>>();
  check(rows.length === 1 && rows[0].text === 'pineapple on stream please', 'only the new line is saved with the take (the read-back one is not saved again)', rows);
  if (hubMsg) await reg.actOnStreamChat(emit, String(session), { type: 'hide', id: hubMsg.id });
  const stored = live.ok ? await AudienceMessage.findById(live.line.id).lean<{ hiddenAt?: Date | null }>() : null;
  check(Boolean(stored?.hiddenAt), 'hidden in Stream chat: hidden on the watch page');
  check(!(await chatHistory(String(session), false)).some((l) => live.ok && l.id === live.line.id), 'attendees no longer get it');
  const savedHidden = await StreamChatMessage.findOne({ sessionId: session, mid: hubMsg?.id }).lean<{ hidden?: boolean }>();
  check(savedHidden?.hidden === true, 'and the copy saved with the take is hidden');
  if (early.ok) {
    await hideOnWatchPage(String(session), early.line.id, true);
    await reg.sendCueEvent(emit, String(session), { type: 'hidden', id: early.line.id, hidden: true });
    check(reg.hubOf(String(session))?.snapshot().messages.find((m) => m.externalId === early.line.id)?.hidden === true, 'hidden on the watch page side: hidden in Stream chat');
  }
  reg.closeStreamChat(String(session));
  await AudienceMessage.deleteMany({ sessionId: session });
  await Registrant.deleteMany({ _id: rid });
  await Webinar.deleteMany({ _id: w._id });
  void made;
}

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  await openCheckDb('stream-chat');
  // Build the unique (sessionId, mid) index before the first write: on a fresh database under load the
  // background build can lag the re-sent batch, which then lands twice.
  const { StreamChatMessage: Model } = await import('../../../models/StreamChatMessage');
  await Model.init();
  const made = { ids: [] as Id[] };
  const session = oid();
  const host = oid();
  const rec = oid();
  try {
    await savingStep(session, host, rec, made);
    await restStep(session, host, rec, made);
    await watchPageStep(session, host, made);
    await leaseStep(redis.port);
  } catch (error) {
    check(false, 'ran without throwing', (error as Error).stack);
  } finally {
    const { StreamChatMessage } = await import('../../../models/StreamChatMessage');
    await StreamChatMessage.deleteMany({ sessionId: session });
    for (const name of ['sessions', 'users', 'workspaces', 'projects', 'recordings']) await mongoose.connection.collection(name).deleteMany({ _id: { $in: made.ids } });
    await closeCheckDb();
    redis.child.kill();
  }
  process.stdout.write(`${failed ? 'FAILED' : 'ALL PASS'}: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

void main();
