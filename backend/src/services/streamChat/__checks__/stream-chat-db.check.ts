/**
 * The stream chat against a real Mongo and a real Redis:
 *  - saving: a batch that arrives during a take is written with the take's
 *    id and its place on the take's clock (pauses cut), a re-sent batch is
 *    not written twice, chat before the take is not kept, hide and
 *    moderation are written to the saved copy;
 *  - the take's chat through the REST handlers (Library, editor): read with
 *    the workspace's blocked words masked, CSV and JSON export, delete
 *    (editors only; another account gets 404); blocked words PUT for owners;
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
    srv.listen(0, () => { const port = (srv.address() as net.AddressInfo).port; srv.close(() => resolve(port)); });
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
