/**
 * A saved scene edit reaches the stage at once (owner bug 2026-12-18: the
 * logo hidden in the studio's scene editor stayed on the stage), against a
 * real Mongo through the real controllers:
 *
 * - a session on air (the finished show recording) with a pin left from the
 *   old "Send to air" behaviour: the stage shows the setup as saved and the
 *   leftover pin is dropped
 * - the Show panel had switched the logo on: hiding it in the studio's editor
 *   (PUT /api/sessions/:id/scenes) hides it on the stage and drops that switch
 *   only; another layer's switch stays
 * - showing it again from the Setups editor (PUT /api/setups/:id) shows it
 * - an edit to another scene (Studio Mode's lined-up one) is in the stage
 *   state's scenes at once, and the on-air scene stays the same
 *
 *   run:   npx tsx src/services/__checks__/scene-edit-live-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI's server). Uses its own database
 *          (utils/__checks__/checkDb) and its own throwaway redis-server;
 *          LiveKit is pointed at a closed port.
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

process.env.MONGODB_URI = checkDbUri('scene-edit-live');
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.EMAIL_MODE = 'outbox';
process.env.LIVEKIT_WS_URL = 'ws://127.0.0.1:9';

type Layer = { id: string; type: string; name: string; x: number; y: number; w: number; h: number; visible?: boolean; props: Record<string, unknown> };
type SceneDoc = { id: string; name: string; layers: Layer[] };

const L = (id: string, type: string, name: string, props: Record<string, unknown>, visible = true): Layer => ({ id, type, name, x: 5, y: 5, w: 20, h: 10, visible, props });
const game = (logoOn: boolean): SceneDoc => ({ id: 'game', name: 'Game night', layers: [
  L('grid', 'grid', 'Everyone on stage', {}),
  L('logo', 'text', 'Logo', { text: 'CUE LOGO' }, logoOn),
  L('title', 'text', 'Title', { text: 'Tonight' }),
] });
const chat = (text: string): SceneDoc => ({ id: 'chat', name: 'Just chatting', layers: [L('words', 'text', 'Words', { text })] });

/** Runs an Express handler with a plain request and answer. */
async function call(handler: (req: Request, res: Response) => Promise<void>, req: { userId: string; method: string; params: Record<string, string>; body: unknown }): Promise<{ status: number; body: Record<string, unknown> }> {
  const out = { status: 200, body: {} as Record<string, unknown> };
  const res = { status(code: number) { out.status = code; return this; }, json(b: Record<string, unknown>) { out.body = b; return this; } };
  await handler({ user: { userId: req.userId }, method: req.method, params: req.params, body: req.body, query: {} } as unknown as Request, res as unknown as Response);
  return out;
}

const layerOf = (scene: { layers: Layer[] } | undefined, id: string) => scene?.layers.find((l) => l.id === id);

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  await openCheckDb('scene-edit-live');
  try {
    const { default: Session } = await import('../../models/Session');
    const { default: Setup } = await import('../../models/Setup');
    await Promise.all([Session.init(), Setup.init()]);
    const { readStageState } = await import('../stageState');
    const { getSessionScenes, putSessionScenes } = await import('../../controllers/sessionScenesController');
    const { updateSetup } = await import('../../controllers/setupController');
    const { normalizeShow } = await import('../../utils/showState');

    const hostId = new mongoose.Types.ObjectId();
    const host = String(hostId);
    const setup = await Setup.create({ userId: hostId, name: 'Game night', isDefault: true, scenes: [game(true), chat('Hello')] });
    const setupId = String(setup._id);
    const oldPin = { sceneId: 'game', scene: { ...game(true), layers: game(true).layers.map((l) => (l.id === 'title' ? { ...l, props: { text: 'Stale' } } : l)) }, at: new Date() };
    const show = { rev: 3, layers: { logo: { on: true, at: 1 }, title: { on: false, at: 2 } } };
    const session = await Session.create({
      userId: hostId, name: 'Show', date: new Date(), startTime: '15:00', endTime: '16:00', timezone: 'UTC', status: 'active',
      live: { setupId: setup._id, sceneId: 'game', at: Date.now(), pinned: oldPin }, show, recordingActive: true, recordProgram: true,
    });
    const sessionId = String(session._id);

    // 1. On air with a leftover pin: the stage shows the setup as saved, the pin goes.
    const first = await readStageState(sessionId);
    check(first?.scene?.held === true, 'the finished-show recording puts the scene on air', first?.scene?.held);
    check(layerOf(first?.scene?.active as unknown as SceneDoc, 'title')?.props.text === 'Tonight', 'the stage draws the saved scene, not the old pin');
    check(!(await Session.findById(sessionId).lean())?.live?.pinned, 'the leftover pin is dropped');

    // 2. Hide the logo in the studio's editor: on the stage at once, the Show panel's logo switch dropped, the title's kept.
    const hidden = await call(putSessionScenes, { userId: host, method: 'PUT', params: { id: sessionId }, body: { scenes: [game(false), chat('Hello')] } });
    check(hidden.status === 200, 'the host saves through the session', hidden);
    const afterHide = await readStageState(sessionId);
    check(layerOf(afterHide?.scene?.active as unknown as SceneDoc, 'logo')?.visible === false, 'the stage scene has the logo hidden');
    const showNow = normalizeShow((await Session.findById(sessionId).lean())?.show);
    check(!('logo' in showNow.layers), 'the Show panel switch for the logo is dropped', showNow.layers);
    check(showNow.layers.title?.on === false, 'the switch of a layer the edit did not touch stays', showNow.layers);
    check(!(await Session.findById(sessionId).lean())?.live?.pinned, 'nothing is pinned on air');

    // 3. Show it again from the Setups editor: same rule.
    const rev = (await Setup.findById(setupId).lean())?.scenesRev;
    const shown = await call(updateSetup, { userId: host, method: 'PUT', params: { id: setupId }, body: { scenes: [game(true), chat('Hello')], scenesRev: rev } });
    check(shown.status === 200, 'the Setups editor saves', shown.body.message);
    const afterShow = await readStageState(sessionId);
    check(layerOf(afterShow?.scene?.active as unknown as SceneDoc, 'logo')?.visible === true, 'the stage scene shows the logo again');

    // 4. Studio Mode's next scene: its edit is in the stage state at once, the on-air scene stays.
    // The studio editor works against the session's revision (GET /api/sessions/:id/scenes), as the browser does.
    const opened = await call(getSessionScenes, { userId: host, method: 'GET', params: { id: sessionId }, body: {} });
    const rev2 = (opened.body.setup as { scenesRev?: number } | undefined)?.scenesRev;
    const next = await call(putSessionScenes, { userId: host, method: 'PUT', params: { id: sessionId }, body: { scenes: [game(true), chat('Welcome back')], scenesRev: rev2 } });
    check(next.status === 200, 'an edit of the next scene saves', next);
    const afterNext = await readStageState(sessionId);
    const lined = afterNext?.scene?.scenes.find((s) => s.id === 'chat') as unknown as SceneDoc | undefined;
    check(layerOf(lined, 'words')?.props.text === 'Welcome back', 'the lined-up scene carries the edit');
    check(afterNext?.scene?.sceneId === 'game', 'the scene on stage stays the same');
  } finally {
    await closeCheckDb();
    redis.kill();
  }
  process.stdout.write(`scene-edit-live-db: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

void main().catch((error: unknown) => { process.stdout.write(`scene-edit-live-db crashed: ${(error as Error).stack}\n`); process.exit(1); });
