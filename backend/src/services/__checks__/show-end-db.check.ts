/**
 * Ending a session while it is on air, against a real Mongo (studio roles
 * audit #4 and #15, services/showEnd.ts, socket end-session):
 *
 * - every stream still going out (active or starting) is stopped; a stopped
 *   one is left alone; LiveKit not answering stops nothing and never throws
 * - the session's live setup, show state and slide positions are cleared
 * - "End for everyone" from the host: the session is ended, the room is told,
 *   and the stage state is the ended one: no scene (not even the default
 *   setup's) and a room mirror with nobody on stage, no scene, no show
 * - a producer cannot end while the host is there
 * - a pack switch from the Show panel takes the old pack's ticker, lower third
 *   and moment off air and keeps the countdown and goal
 *
 *   run:   npx tsx src/services/__checks__/show-end-db.check.ts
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

/** The stage state reads talks and consent from the studio store: a throwaway redis-server, never a shared one. */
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

process.env.MONGODB_URI = checkDbUri('show-end');
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.EMAIL_MODE = 'outbox';
process.env.LIVEKIT_WS_URL = 'ws://127.0.0.1:9';

type Listener = (...args: unknown[]) => Promise<void> | void;
interface Emitted { room: string; event: string; payload: unknown }

/** Just enough of socket.io for the handlers: rooms that record what was sent. */
function fakeIo(sent: Emitted[]) {
  const to = (room: string) => ({ emit: (event: string, payload: unknown) => { sent.push({ room, event, payload }); }, except: () => ({ emit: () => undefined }) });
  return { to, in: () => ({ fetchSockets: async () => [], disconnectSockets: () => undefined }) };
}

function fakeSocket(userId: string) {
  const listeners = new Map<string, Listener>();
  return { data: { userId }, on: (event: string, fn: Listener) => { listeners.set(event, fn); }, emit: () => undefined, listeners };
}

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  await openCheckDb('show-end');
  try {
    const { default: Session } = await import('../../models/Session');
    const { default: Setup } = await import('../../models/Setup');
    await Promise.all([Session.init(), Setup.init()]);
    const { stopStreamsOf, endOnAir } = await import('../showEnd');
    const { readStageState } = await import('../stageState');
    const { roomMirror } = await import('../stageView');
    const { clearPackShow } = await import('../showControl');
    const { normalizeShow } = await import('../../utils/showState');
    const { registerSessionHandlers } = await import('../../socket/handlers/sessionHandlers');

    // 1. Streams: active and starting ones are stopped, a finished one is not; LiveKit down stops nothing.
    const stopped: string[] = [];
    const ops = {
      list: async () => [{ egressId: 'eg-live', active: true, starting: false }, { egressId: 'eg-start', active: false, starting: true }, { egressId: 'eg-done', active: false, starting: false }],
      stop: async (id: string) => { stopped.push(id); if (id === 'eg-start') throw new Error('already gone'); },
    };
    const n = await stopStreamsOf('room-1', ops);
    check(stopped.join(',') === 'eg-live,eg-start' && n === 1, 'stops the active and starting streams only, counts the ones that stopped', { stopped, n });
    check(await stopStreamsOf('room-1', { list: async () => { throw new Error('egress down'); }, stop: async () => undefined }) === 0, 'LiveKit not answering stops nothing and does not throw');
    // Studio leftovers #6: an unreachable LiveKit (a call that never answers) is cut off, and never holds the end.
    const never = () => new Promise<never>(() => undefined);
    let t0 = Date.now();
    check(await stopStreamsOf('room-1', { list: never, stop: async () => undefined }, 200) === 0 && Date.now() - t0 < 1500, 'a LiveKit that never answers is given up on after the timeout', Date.now() - t0);
    t0 = Date.now();
    const hung = await stopStreamsOf('room-1', { list: async () => [{ egressId: 'eg-a', active: true }, { egressId: 'eg-b', active: true }], stop: never }, 200);
    check(hung === 0 && Date.now() - t0 < 1500, 'stops that never answer are cut off together, not one after another', Date.now() - t0);

    // A host with a default setup and a chosen one, and a session on air with a show running.
    const scene = (id: string, name: string) => ({ id, name, layers: [] });
    const userId = new mongoose.Types.ObjectId();
    await Setup.create({ userId, name: 'Default', isDefault: true, scenes: [scene('d1', 'Default scene')] });
    const chosen = await Setup.create({ userId, name: 'Neon', isDefault: false, scenes: [scene('n1', 'Starting soon'), scene('n2', 'Live')] });
    const show = { rev: 4, ticker: { on: true, text: 'Stay close. The night is young.', at: 1 }, lowerThird: { id: 'lt', title: 'New challenger', subtitle: '', seconds: 0, until: null, on: true, shownAt: 1, hiddenAt: null }, lastMoment: 'Mission clear', countdown: { phase: 'running', durationMs: 60000, endsAt: Date.now() + 60000, remainingMs: 60000, at: 1 }, goal: { on: true, label: 'Subs', current: 3, target: 10, at: 1 } };
    const base = { userId, name: 'Show', date: new Date(), startTime: '15:00', endTime: '16:00', timezone: 'UTC', status: 'active' as const };
    const s1 = await Session.create({ ...base, live: { setupId: chosen._id, sceneId: 'n2', at: Date.now() }, show, slides: { deck: 3 } });

    // 2. endOnAir clears what is on air and names the setup that was live.
    await Session.updateOne({ _id: s1._id }, { $set: { sceneOverlay: { setupId: chosen._id, patch: { scenes: {} }, rev: 2 } } });
    t0 = Date.now();
    const out = await endOnAir(null, String(s1._id), { list: never, stop: async () => undefined }, 2000);
    const held = Date.now() - t0;
    const after = await Session.findById(s1._id).lean();
    check(out.setupId === String(chosen._id), 'returns the setup that was live', out);
    check(held < 1000, 'the end does not wait for LiveKit', held);
    check(!after?.live && !after?.show && !after?.slides && !after?.sceneOverlay, 'live setup, show, slides and the session-only scene edits cleared', after);
    check(await out.streams === 0, 'the stop settles later and reports nothing stopped');

    // 3. The host ends the session over the socket: ended, told, and the stage is empty for the renderer.
    const s2 = await Session.create({ ...base, live: { setupId: chosen._id, sceneId: 'n2', at: Date.now() }, show });
    const sent: Emitted[] = [];
    const producerId = new mongoose.Types.ObjectId();
    await Session.updateOne({ _id: s2._id }, { $push: { crew: { userId: producerId, name: 'P', role: 'producer' } } });
    const io = fakeIo(sent);
    const asProducer = fakeSocket(String(producerId));
    registerSessionHandlers(io as never, asProducer as never);
    await asProducer.listeners.get('end-session')?.(String(s2._id));
    check((await Session.findById(s2._id).lean())?.status === 'active', 'a producer cannot end while the host is there');

    const asHost = fakeSocket(String(userId));
    registerSessionHandlers(io as never, asHost as never);
    await asHost.listeners.get('end-session')?.(String(s2._id));
    const ended = await Session.findById(s2._id).lean();
    check(ended?.status === 'ended' && !ended.live && !ended.show, 'host End: session ended, live setup and show cleared', ended);
    check(sent.some((e) => e.event === 'session-ended'), 'the room is told the session ended');
    check(sent.some((e) => e.event === 'stage-state'), 'the stage state is sent again after the end');
    // End leaves promptly (owner P0 2026-12-20): the room hears the end before the streams and recordings are stopped.
    const endAt = sent.findIndex((e) => e.event === 'session-ended');
    const stageAt = sent.findIndex((e) => e.event === 'stage-state');
    check(endAt >= 0 && endAt < stageAt, 'session-ended goes out before the slow end work', sent.map((e) => e.event));
    // The host's own leave-studio arrives right after End: it must not start a host-away countdown on the ended show.
    const { hostAway, hostAwaySince, hostBack } = await import('../hostPresence');
    hostAway(io as never, String(s2._id));
    check(hostAwaySince(String(s2._id)) === null, 'the host leaving right after End starts no host-away countdown');
    hostBack(io as never, String(s2._id));
    hostAway(io as never, String(s2._id));
    check(hostAwaySince(String(s2._id)) !== null, 'once the host is back, a later drop is a drop again');
    hostBack(io as never, String(s2._id));
    // The acknowledgement answers the host's browser as soon as the room was told.
    const s5 = await Session.create({ ...base });
    let acked: unknown = null;
    await asHost.listeners.get('end-session')?.(String(s5._id), (r: unknown) => { acked = r; });
    check((acked as { ok?: boolean } | null)?.ok === true, 'end-session answers ok', acked);
    const state = await readStageState(String(s2._id));
    check(Boolean(state?.ended) && state?.scene === null, 'an ended session shows no setup, not even the default one', state?.scene);
    const mirror = state ? roomMirror(state, null, null) : null;
    check(Boolean(mirror && 'ended' in mirror && mirror.ended) && mirror?.stage.length === 0 && mirror?.scene === null && mirror?.show === null, 'the renderer gets an empty stage', mirror);
    const live = await readStageState(String(s1._id));
    check(!live?.ended && live?.scene?.setupId !== undefined, 'a session that has not ended still shows its setup', live?.scene);

    // 4. A pack switch takes the old pack's words off air, the countdown and goal carry on.
    const s3 = await Session.create({ ...base, show });
    check(await clearPackShow(String(s3._id)), 'pack switch write lands');
    const sw = normalizeShow((await Session.findById(s3._id).lean())?.show);
    check(!sw.ticker.on && sw.ticker.text === '' && sw.lowerThird === null && sw.lastMoment === '', 'old ticker, lower third and moment cleared', sw);
    check(sw.countdown.phase === 'running' && sw.goal.on && sw.goal.label === 'Subs' && sw.rev === 5, 'countdown and goal kept, revision moved on', sw);
  } finally {
    await closeCheckDb();
    redis.kill();
  }
  process.stdout.write(`show-end-db: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

void main().catch((error: unknown) => { process.stdout.write(`show-end-db crashed: ${(error as Error).stack}\n`); process.exit(1); });
