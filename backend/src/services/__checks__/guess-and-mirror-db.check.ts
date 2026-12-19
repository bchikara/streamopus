/**
 * Two fixes from the security review of load round 2 (docs/LOAD_TEST.md):
 *
 * 1. Guessing webinar links from one connection is limited. The per-link limit
 *    (rateLimit.ts watchLimiter, keyed by connection + id) gives every guessed id
 *    a fresh allowance, so every /public/:publicId and /watch/:token route also
 *    counts misses per connection (scaleLimits.ts watchMissLimiter).
 * 2. The room metadata mirror (services/stageState.ts mirrorStageToRoom) skips a
 *    write only when the hash shared in Redis (services/stageMirrorStore.ts)
 *    matches, so a second API process (a second module instance here, with its
 *    own memory) never skips a change the other one made in between. The hash
 *    has a TTL, goes when the session ends or a write fails, and the in-memory
 *    fallback store is bounded.
 *
 *   run:   npx tsx src/services/__checks__/guess-and-mirror-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI's server). Own database and own
 *          throwaway redis-server, both gone at the end. LiveKit is stubbed.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createRequire } from 'node:module';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import mongoose from 'mongoose';
import { checkDbUri, closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';
import type { RoomServiceClient as RoomClient } from 'livekit-server-sdk';
import type { StageState } from '../stageState';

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
    srv.listen(0, '127.0.0.1', () => { const port = (srv.address() as AddressInfo).port; srv.close(() => resolve(port)); });
  });
}

async function throwawayRedis(): Promise<ChildProcess> {
  if (spawnSync('redis-server', ['--version']).status !== 0) throw new Error('redis-server is not installed; this check never uses a shared Redis');
  const port = await freePort();
  const child = spawn('redis-server', ['--port', String(port), '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
  process.env.REDIS_HOST = '127.0.0.1';
  process.env.REDIS_PORT = String(port);
  process.env.REDIS_URL = '';
  for (let i = 0; i < 50; i++) {
    const up = await new Promise<boolean>((r) => { const s = net.connect(port, '127.0.0.1', () => { s.end(); r(true); }); s.on('error', () => r(false)); });
    if (up) return child;
    await pause(100);
  }
  throw new Error('throwaway redis did not start');
}

process.env.MONGODB_URI = checkDbUri('guess-mirror');
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.EMAIL_MODE = 'outbox';
process.env.SOCIAL_QUEUE_PREFIX = `check-${process.pid}`;
process.env.LIVEKIT_WS_URL = 'ws://127.0.0.1:1';

type Handler = (...args: unknown[]) => unknown;
interface RouteLayer { route?: { path: string; stack: Array<{ handle: Handler }> } }

/** Every public link route counts misses per connection before its per-link limit. */
async function routesWired(): Promise<void> {
  const { default: router } = await import('../../routes/webinarRoutes');
  const { watchMissLimiter } = await import('../../middleware/scaleLimits');
  const { watchLimiter } = await import('../../middleware/rateLimit');
  const layers = (router as unknown as { stack: RouteLayer[] }).stack.filter((l) => l.route && /:(publicId|token)\b/.test(l.route.path));
  check(layers.length >= 12, 'found the public link routes', layers.length);
  for (const l of layers) {
    const handles = l.route!.stack.map((s) => s.handle);
    const miss = handles.indexOf(watchMissLimiter as unknown as Handler);
    const link = handles.indexOf(watchLimiter as unknown as Handler);
    check(miss === 0, `${l.route!.path}: misses counted per connection first`, { miss });
    if (link >= 0) check(miss < link, `${l.route!.path}: before the per-link limit`);
  }
}

/** Requests `n` different ids from one connection; returns the statuses. */
async function guess(app: import('express').Express, prefix: string, n: number): Promise<number[]> {
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  const port = (server.address() as AddressInfo).port;
  const out: number[] = [];
  try {
    for (let i = 0; i < n; i++) out.push((await fetch(`http://127.0.0.1:${port}/${prefix}/guess-${i}`)).status);
  } finally {
    server.close();
  }
  return out;
}

async function guessing(): Promise<void> {
  const { default: express } = await import('express');
  const { rateLimitStoreReady } = await import('../../middleware/rateLimitStore');
  const { watchMissLimiter } = await import('../../middleware/scaleLimits');
  const { watchLimiter } = await import('../../middleware/rateLimit');
  check(await rateLimitStoreReady(10_000), 'limiter store on the throwaway Redis');
  const unknown = (_req: import('express').Request, res: import('express').Response) => { res.status(404).json({ success: false }); };
  const before = express();
  before.get('/old/:publicId', watchLimiter, unknown);
  const old = await guess(before, 'old', 320);
  check(old.every((s) => s === 404), 'the per-link limit alone lets 320 different ids through (the finding)', old.filter((s) => s !== 404).length);
  const after = express();
  after.get('/public/:publicId', watchMissLimiter, watchLimiter, unknown);
  const now = await guess(after, 'public', 320);
  const first429 = now.indexOf(429);
  check(first429 === 300, 'with the miss limit, the 301st different id from one connection is refused', first429);
  check(now.slice(first429).every((s) => s === 429), 'and every guess after it');
}

/** Loads services/stageState.ts afresh with its own studio store, like a second API process. */
function loadProcess(): typeof import('../stageState') {
  const req = createRequire(__filename);
  for (const m of ['../stageState', '../stageMirrorStore', '../studioStore']) delete req.cache[req.resolve(m)];
  return req('../stageState') as typeof import('../stageState');
}

function stateOf(sessionId: string, stage: string[], ended = false): StageState {
  return {
    sessionId, hostId: stage[0], stage, order: stage, looks: {}, producers: [], talks: [], talkback: [], scene: null,
    guestCan: { screen: true, chat: true, unmute: true }, mayUnmute: [], show: DEFAULT_SHOW_FOR_CHECK, serverNow: Date.now(), next: null,
    needConsent: [], rehearsal: { on: false, record: false, since: 0 }, hands: [], spotlight: null, presenters: [], recordSkip: {}, mixMinus: false, ...(ended ? { ended: true } : {}),
  };
}
let DEFAULT_SHOW_FOR_CHECK: StageState['show'];

async function mirror(): Promise<void> {
  DEFAULT_SHOW_FOR_CHECK = (await import('../../utils/showState')).DEFAULT_SHOW as StageState['show'];
  // The copy stageState.ts requires (an import() could load the SDK's other build, untouched by the stub).
  const { RoomServiceClient } = createRequire(__filename)('livekit-server-sdk') as typeof import('livekit-server-sdk');
  const writes: Array<{ room: string; stage: string[] }> = [];
  let refuse = false;
  RoomServiceClient.prototype.updateRoomMetadata = async function (room: string, metadata: string) {
    if (refuse) throw new Error('requested room does not exist');
    writes.push({ room, stage: (JSON.parse(metadata) as { stage: string[] }).stage });
    return {} as Awaited<ReturnType<RoomClient['updateRoomMetadata']>>;
  } as RoomClient['updateRoomMetadata'];

  const a = loadProcess();
  const b = loadProcess();
  check(a !== b && a.mirrorStageToRoom !== b.mirrorStageToRoom, 'two separate module instances (two processes)');
  const sid = 'mirror-room-1';
  const x = stateOf(sid, ['host', 'sam']);
  const y = stateOf(sid, ['host']);
  await a.mirrorStageToRoom(x);
  check(writes.length === 1, 'process A writes the first stage');
  await a.mirrorStageToRoom({ ...x, serverNow: Date.now() + 5 });
  check(writes.length === 1, 'the same on-air view again costs no LiveKit call');
  await b.mirrorStageToRoom(y);
  check(writes.length === 2, 'process B writes its change (Sam taken off)');
  await a.mirrorStageToRoom(x);
  check(writes.length === 3 && writes[2].stage.join() === 'host,sam', 'process A then writes its change back: not skipped on its own stale memory', writes.map((w) => w.stage.join()));
  await b.mirrorStageToRoom(x);
  check(writes.length === 3, 'process B sees the shared hash and skips the same view');
  await a.mirrorStageToRoom(x, { force: true });
  check(writes.length === 4, 'a forced mirror (join, egress start) writes anyway');

  const { default: Redis } = await import('ioredis');
  const { redisOptions } = await import('../../config/redis');
  const redis = new Redis(redisOptions());
  const store = await import('../stageMirrorStore');
  const ttl = await redis.ttl(`studio:stage-mirror:${sid}`);
  check(ttl > 0 && ttl <= store.MIRROR_TTL_SECONDS, 'the shared hash has a TTL', ttl);

  refuse = true;
  await a.mirrorStageToRoom(y);
  refuse = false;
  check((await redis.exists(`studio:stage-mirror:${sid}`)) === 0, 'a failed write forgets the hash');
  await b.mirrorStageToRoom(x);
  check(writes.length === 5, 'so the next mirror writes again');

  await a.mirrorStageToRoom(stateOf(sid, ['host'], true));
  check(writes.length === 6 && writes[5].stage.length === 0, 'the ended session is mirrored as an empty stage');
  check((await redis.exists(`studio:stage-mirror:${sid}`)) === 0, 'and its hash is not kept');
  await redis.quit();
}

/** Ending the session (SessionStateService) drops the room's hash. */
async function sessionEnd(): Promise<void> {
  const { default: Session } = await import('../../models/Session');
  const { default: sessionState } = await import('../SessionStateService');
  const store = await import('../stageMirrorStore');
  await Session.init();
  const s = await Session.create({
    userId: new mongoose.Types.ObjectId(), projectId: new mongoose.Types.ObjectId(), name: 'Mirror show', date: new Date(),
    startTime: '15:00', endTime: '16:00', timezone: 'UTC', status: 'active',
  });
  const sid = String(s._id);
  await store.markMirrored(sid, 'h1');
  check((await store.mirroredHash(sid)) === 'h1', 'a live session keeps its hash');
  await sessionState.updateSessionStatus(sid, 'ended');
  await pause(200);
  check((await store.mirroredHash(sid)) === null, 'ending the session drops it');
}

/** The studio store's memory copy (Redis fallback) cannot grow without bound. */
async function bounded(): Promise<void> {
  const { MEMORY_KEEP, memoryStore } = await import('../studioStore');
  const mem = memoryStore();
  for (let i = 0; i <= MEMORY_KEEP; i++) await mem.set(`k${i}`, 'v', 3600);
  check((await mem.get('k0')) === null, 'past the cap the oldest keys go');
  check((await mem.get(`k${MEMORY_KEEP}`)) === 'v', 'the newest key stays');
  let kept = 0;
  for (let i = 0; i <= MEMORY_KEEP; i++) if ((await mem.get(`k${i}`)) !== null) kept++;
  check(kept <= MEMORY_KEEP, 'at most MEMORY_KEEP keys are held', kept);
}

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  await openCheckDb('guess-mirror');
  try {
    await routesWired();
    await guessing();
    await mirror();
    await sessionEnd();
    await bounded();
  } finally {
    await closeCheckDb();
    redis.kill();
  }
  process.stdout.write(`\n${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

void main().catch((e: Error) => { process.stdout.write(`FAIL ${e.stack ?? e.message}\n`); process.exit(1); });
