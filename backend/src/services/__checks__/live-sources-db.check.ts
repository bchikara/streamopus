/**
 * The code and 3D sources driven live (services/liveSourceStore.ts,
 * utils/liveSources.ts; tracker live-presentation-misc), against a real Mongo:
 *
 * - the host types code: kept on the session, the saved setup untouched
 * - a guest may not, a guest presenter ("Can advance slides") may, someone
 *   outside the show may not
 * - three quick changes at once (code, language, lines) all land
 * - the stage state's on-air scene, and the scenes list, show the live code
 *   and the live 3D view; it survives a fresh read (a reload)
 * - a 3D change to a code source, or an unknown layer, is refused
 * - auto-rotate is anchored in server time
 * - an ended show refuses changes
 * - 3D model uploads (security review 2026-12-19), through the real route's guards: a guest
 *   account is refused, a read-only account gets 402, an active account passes; a stored model
 *   is a hidden library row whose size grows the uploader's storage total
 *
 *   run:   npx tsx src/services/__checks__/live-sources-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI's server). Uses its own database
 *          (utils/__checks__/checkDb) and its own throwaway redis-server;
 *          LiveKit is pointed at a closed port.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import mongoose from 'mongoose';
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
    srv.listen(0, '127.0.0.1', () => { const port = (srv.address() as net.AddressInfo).port; srv.close(() => resolve(port)); });
  });
}

/** The stage state reads talks and consent from the studio store: a throwaway redis-server, never a shared one. */
async function throwawayRedis(): Promise<ChildProcess> {
  if (spawnSync('redis-server', ['--version']).status !== 0) throw new Error('redis-server is not installed; this check never uses a shared Redis');
  const port = await freePort();
  const child = spawn('redis-server', ['--port', String(port), '--bind', '127.0.0.1', '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
  process.env.REDIS_HOST = '127.0.0.1';
  process.env.REDIS_PORT = String(port);
  for (let i = 0; i < 50; i++) {
    const up = await new Promise<boolean>((r) => { const s = net.connect(port, '127.0.0.1', () => { s.end(); r(true); }); s.on('error', () => r(false)); });
    if (up) return child;
    await pause(100);
  }
  throw new Error('throwaway redis did not start');
}

process.env.MONGODB_URI = checkDbUri('live-sources');
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.EMAIL_MODE = 'outbox';
process.env.LIVEKIT_WS_URL = 'ws://127.0.0.1:9';
process.env.USAGE_ENFORCE = 'true';

const MODEL = '/api/setups/assets/m-12345678-1234-4123-8123-123456789abc.glb';
const W = (id: string, props: Record<string, unknown>) => ({ id, type: 'widget', name: id, x: 5, y: 5, w: 40, h: 40, props });
const RAW = [
  { id: 'demo', name: 'Demo', layers: [W('code1', { kind: 'code', code: 'const a = 1;', lang: 'javascript', theme: 'dark', size: 1.6 }), W('model1', { kind: 'model', src: MODEL, yaw: 30, pitch: 15, zoom: 1 })] },
  { id: 'later', name: 'Later', layers: [W('code2', { kind: 'code', code: '' })] },
];

type L = { id: string; props: Record<string, unknown> };
const layerOf = (scene: { layers: L[] } | undefined | null, id: string) => scene?.layers.find((l) => l.id === id);

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  await openCheckDb('live-sources');
  try {
    const { default: Session } = await import('../../models/Session');
    const { default: Setup } = await import('../../models/Setup');
    await Promise.all([Session.init(), Setup.init()]);
    const { readStageState } = await import('../stageState');
    const { setLiveSource } = await import('../liveSourceStore');
    const { sanitizeScenes } = await import('../../utils/sceneSchema');
    const { yawAt, SPIN_DEG_PER_S } = await import('../../utils/liveSources');

    const id = () => new mongoose.Types.ObjectId();
    const [hostId, guestId, presenterId, producerId] = [id(), id(), id(), id()];
    const scenes = sanitizeScenes(RAW);
    if (typeof scenes === 'string') throw new Error(scenes);
    const setup = await Setup.create({ userId: hostId, name: 'Live code', isDefault: true, scenes });
    const session = await Session.create({
      userId: hostId, name: 'Show', date: new Date(), startTime: '15:00', endTime: '16:00', timezone: 'UTC', status: 'active',
      live: { setupId: setup._id, sceneId: 'demo', at: Date.now() },
      crew: [{ userId: guestId, role: 'guest', name: 'Guest' }, { userId: presenterId, role: 'guest', name: 'Presenter' }, { userId: producerId, role: 'producer', name: 'Producer' }],
      presenters: [presenterId],
    });
    const sid = String(session._id);
    const stored = async () => ((await Session.findById(sid).lean())?.liveSources ?? {}) as Record<string, Record<string, unknown>>;

    // 1. The host types.
    const typed = await setLiveSource(sid, String(hostId), 'code1', { kind: 'code', text: 'function hello() {\n  return 42;\n}' });
    check(typed.ok, 'the host types code', typed);
    check((await stored()).code1?.text === 'function hello() {\n  return 42;\n}', 'the code is kept with the session');
    const saved = await Setup.findById(setup._id).lean();
    check(JSON.stringify(saved?.scenes).includes('const a = 1;'), 'the saved setup keeps its own starting code');

    // 2. Who may.
    const guest = await setLiveSource(sid, String(guestId), 'code1', { kind: 'code', text: 'hacked' });
    check(!guest.ok, 'a guest may not change it');
    check((await setLiveSource(sid, String(presenterId), 'code1', { kind: 'code', theme: 'light' })).ok, 'a guest presenter may');
    check((await setLiveSource(sid, String(producerId), 'code1', { kind: 'code', size: 2.2 })).ok, 'a producer may');
    check(!(await setLiveSource(sid, String(id()), 'code1', { kind: 'code', text: 'x' })).ok, 'someone outside the show may not');
    check((await stored()).code1?.text !== 'hacked', 'nothing a refused person sent was kept');

    // 3. Quick changes at once all land.
    await Promise.all([
      setLiveSource(sid, String(hostId), 'code1', { kind: 'code', text: 'print("hi")' }),
      setLiveSource(sid, String(hostId), 'code1', { kind: 'code', lang: 'python' }),
      setLiveSource(sid, String(producerId), 'code1', { kind: 'code', lines: '1' }),
    ]);
    const c = (await stored()).code1;
    check(c?.text === 'print("hi")' && c?.lang === 'python' && c?.lines === '1' && c?.theme === 'light' && c?.size === 2.2, 'three changes at once all landed', c);

    // 4. The 3D view, auto-rotate anchored in server time.
    const T = 2_000_000_000_000;
    check((await setLiveSource(sid, String(hostId), 'model1', { kind: 'model', yaw: 90, pitch: -10, zoom: 1.5 }, () => T)).ok, 'the presenter turns the model');
    check((await setLiveSource(sid, String(hostId), 'model1', { kind: 'model', spin: true }, () => T + 1000)).ok, 'auto-rotate on');
    const m = (await stored()).model1;
    check(m?.spin === true && m?.spinAt === T + 1000 && m?.yaw === 90, 'the spin starts from where it faces', m);
    check(Math.abs(yawAt({ yaw: 90, spin: true, spinAt: T + 1000 }, T + 3000) - (90 + 2 * SPIN_DEG_PER_S)) < 1e-9, 'every renderer computes the same angle');
    check(!(await setLiveSource(sid, String(hostId), 'code1', { kind: 'model', yaw: 1 })).ok, 'a 3D change to a code source is refused');
    check(!(await setLiveSource(sid, String(hostId), 'nope', { kind: 'code', text: 'x' })).ok, 'an unknown source is refused');
    check((await setLiveSource(sid, String(hostId), 'code2', { kind: 'code', text: 'ready for later' })).ok, 'code for a scene not on air yet can be prepared');

    // 5. The stage state (studio, guests, stream renderer), read fresh as after a reload.
    const state = await readStageState(sid);
    const active = state?.scene?.active as unknown as { layers: L[] } | undefined;
    check(layerOf(active, 'code1')?.props.code === 'print("hi")' && layerOf(active, 'code1')?.props.lang === 'python', 'the on-air scene shows the live code');
    check(layerOf(active, 'code1')?.props.lines === '1' && layerOf(active, 'code1')?.props.theme === 'light', 'and its highlight and theme');
    check(layerOf(active, 'model1')?.props.yaw === 90 && layerOf(active, 'model1')?.props.spin === true && layerOf(active, 'model1')?.props.zoom === 1.5, 'the on-air scene shows the live 3D view');
    const later = state?.scene?.scenes.find((s) => s.id === 'later') as unknown as { layers: L[] } | undefined;
    check(layerOf(later, 'code2')?.props.code === 'ready for later', 'the lined-up scene shows the prepared code');

    // 6. An ended show refuses changes and keeps the code.
    await Session.updateOne({ _id: sid }, { $set: { status: 'ended' } });
    check(!(await setLiveSource(sid, String(hostId), 'code1', { kind: 'code', text: 'late' })).ok, 'an ended show refuses changes');
    check((await stored()).code1?.text === 'print("hi")', 'the code typed live stays with the ended session');
    await modelUploads();
  } finally {
    await closeCheckDb();
    redis.kill();
  }
  process.stdout.write(`live-sources-db: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

type Mw = (req: unknown, res: unknown, next: () => void) => unknown;
interface Out { status: number; body?: { code?: string }; next: boolean }

/** Runs the model guards of POST /api/setups/assets (after protect, the limiter and multer) as the route does. */
async function guards(userId: string): Promise<Out> {
  const { default: router } = await import('../../routes/setupRoutes');
  const stack = (router as unknown as { stack: Array<{ route?: { path: string; methods: Record<string, boolean>; stack: Array<{ handle: Mw }> } }> }).stack;
  const route = stack.find((l) => l.route?.path === '/assets' && l.route.methods.post)?.route;
  if (!route) throw new Error('POST /assets not found');
  const chain = route.stack.slice(3, -1).map((l) => l.handle);
  const out: Out = { status: 200, next: false };
  for (const mw of chain) {
    // Each guard either calls next or answers; wait for whichever comes.
    const passed = await new Promise<boolean>((resolve) => {
      const res = { status(n: number) { out.status = n; return res; }, json(b: Out['body']) { out.body = b; resolve(false); return res; } };
      void mw({ user: { userId }, body: { want: 'model' }, params: {} }, res, () => resolve(true));
    });
    if (!passed) return out;
  }
  out.next = true;
  return out;
}

async function modelUploads(): Promise<void> {
  const { default: User } = await import('../../models/User');
  const { acceptModel } = await import('../modelAssets');
  const { libraryBytes, listLibrary, registerAsset } = await import('../assets/registry');
  const { Asset } = await import('../../models/Asset');
  const person = async (name: string, over: Record<string, unknown>) => String((await User.create({ name, email: `${name}-${Date.now()}@cue.check`, emailVerified: true, provider: 'local', ...over }))._id);
  const guest = await person('guest', { provider: 'guest' });
  const ended = await person('ended', { trialEndsAt: new Date(Date.now() - 86_400_000) });
  const active = await person('active', { trialEndsAt: new Date(Date.now() + 5 * 86_400_000) });
  const g = await guards(guest);
  check(!g.next && g.status === 403 && g.body?.code === 'GUEST_ACCOUNT', 'a guest account cannot upload a 3D model', g);
  const r = await guards(ended);
  check(!r.next && r.status === 402 && r.body?.code === 'read-only', 'a read-only account gets 402', r);
  check((await guards(active)).next, 'an active full account passes the guards');

  const owner = { userId: new mongoose.Types.ObjectId(active) };
  const before = await libraryBytes(owner);
  const bytes = Buffer.alloc(123_456);
  const url = '/api/setups/assets/m-12345678-1234-4123-8123-0000000000aa.glb';
  const removed: string[] = [];
  const deps = { store: async () => ({ ok: true as const, url }), remove: async (u: string) => { removed.push(u); }, register: registerAsset };
  const { usageReport } = await import('../usage');
  const usedBefore = (await usageReport(active)).storage.usedBytes;
  const stored = await acceptModel(owner, bytes, 'cube.glb', deps);
  check(stored.ok, 'the model is stored', stored);
  check((await libraryBytes(owner)) - before === bytes.length, 'the storage total grows by the model size');
  check((await usageReport(active)).storage.usedBytes - usedBefore === bytes.length, 'the enforced usage total grows by the model size too');
  const lib = await listLibrary(owner).catch(() => null);
  // Not vacuous: the list must be read, and the model's row must exist (kind 'model') while the list leaves it out.
  const row = await Asset.findOne({ userId: owner.userId, src: url }).select('kind').lean<{ kind?: string } | null>();
  check(row?.kind === 'model', 'the model has its own (hidden) library row', row);
  check(lib !== null && !lib.assets.some((a) => a.src === url) && lib.storage.libraryBytes === before + bytes.length, 'hidden from the library list, counted in its storage', lib?.storage);

  // An account at its limit (library bytes seeded up to the plan's storage): the next model is refused with 402, nothing stored.
  const full = await person('full', { trialEndsAt: new Date(Date.now() + 5 * 86_400_000) });
  const fullOwner = { userId: new mongoose.Types.ObjectId(full) };
  const limit = (await usageReport(full)).storage.limitBytes;
  await Asset.create({ userId: fullOwner.userId, name: 'Big picture', kind: 'image', src: '/api/setups/assets/00000000-0000-4000-8000-0000000000ff.png', sizeBytes: limit - 1000, source: 'scene' });
  let storedFull = false;
  const atLimit = await acceptModel(fullOwner, bytes, 'cube.glb', { ...deps, store: async () => { storedFull = true; return { ok: true as const, url }; } });
  check(!atLimit.ok && atLimit.status === 402 && !storedFull, 'an account at its storage limit has its model refused with 402, nothing stored', atLimit);

  // The row cannot be written: the stored file is deleted again, the upload fails.
  const orphan = '/api/setups/assets/m-12345678-1234-4123-8123-0000000000bb.glb';
  const lost = await acceptModel(owner, bytes, 'cube.glb', { ...deps, store: async () => ({ ok: true as const, url: orphan }), register: async () => null });
  check(!lost.ok && lost.status === 500 && removed.includes(orphan), 'a model whose library row fails is deleted, not left uncounted', { lost, removed });
}

void main().catch((error: unknown) => { process.stdout.write(`live-sources-db crashed: ${(error as Error).stack}\n`); process.exit(1); });
