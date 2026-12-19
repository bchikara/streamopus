/**
 * "Change pack" to a workspace's own packs and the Show panel's packs per
 * session, against a real Mongo (docs/THEME_PACKS.md 14):
 *
 * - a look change to an imported pack is built by the server from the stored
 *   version (theme layers with that version's key, its stinger video), scenes
 *   in the body are never used, and the result passes the look rules
 * - an imported pack of another workspace, a turned-off one and a look pack are
 *   not found; a forged theme layer with another key is refused by the rules
 * - on air, a switch to an imported or builder pack asks once (needsConfirm),
 *   writes nothing, then applies with the confirm
 * - a switch to a builder pack from the Show panel is built from its manifest
 * - GET /api/sessions/:id/packs answers the host's workspace packs to a
 *   producer from another account (never the producer's own), only packs
 *   that are on, the latest version plus the one in use, no scan; a guest is
 *   403 and a stranger 404
 * - GET /api/sessions/:id/recording-mode tells a producer Record is host-only
 *   when the webinar says so, and the host that they may record
 *
 *   run:   npx tsx src/services/packs/__checks__/pack-switch-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI's server). Own database and its own
 *          throwaway redis-server on a free port; both are gone at the end.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import mongoose from 'mongoose';
import type { Request, Response } from 'express';
import { checkDbUri, closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail).slice(0, 600)}`}\n`);
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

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

process.env.MONGODB_URI = checkDbUri('pack-switch');
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.EMAIL_MODE = 'outbox';

type Doc = { id: string; pack?: { id: string; slot: string; version: string }; layers: Array<{ id: string; type: string; props: Record<string, unknown>; pack?: { key: string } }>; transition?: { type: string; src?: string; art?: string } };
const KEY1 = 'a'.repeat(32), KEY2 = 'b'.repeat(32), FOREIGN = 'c'.repeat(32), OFF = 'd'.repeat(32);

/** An imported code pack's stored manifest, as utils/packManifest.ts keeps it. */
const importManifest = (id: string, version: string, extra: Record<string, unknown> = {}) => ({
  format: 1, id, name: 'Night Shift', version, legal: 'Mine.', contract: 'cue-widget-1', accent: '#FF2D9A', tokens: { ink: '#101018', paper: '#F5F5F5' }, palettes: ['dusk', 'noon'],
  copy: {}, webcam: { x: 1500, y: 700, width: 380, height: 300 }, chatSlot: null, moments: ['Clutch play', 'GG'], lowerThirds: [{ title: 'Night Shift', subtitle: 'Live now' }], ticker: ['Thanks for the raid'],
  css: [], options: {}, slots: { startingSoon: { entry: 'scenes/journey.html', overlay: false }, live: { entry: 'scenes/gameplay.html', overlay: true }, liveNoCam: { entry: 'scenes/nocam.html', overlay: true }, brb: { entry: 'scenes/brb.html', overlay: false } },
  stinger: { file: 'exports/stinger.webm', cutAt: 600, ms: 1400 }, fallback: { still: 'plates/still.png' }, ...extra,
});

function fakeRes() {
  const out: { status: number; body: Record<string, unknown> } = { status: 200, body: {} };
  const res = { status(n: number) { out.status = n; return res; }, json(b: Record<string, unknown>) { out.body = b; return res; } } as unknown as Response;
  return { res, out };
}
const req = (id: string, userId: string) => ({ params: { id }, user: { userId }, body: {} }) as unknown as Request;

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  await openCheckDb('pack-switch');
  try {
    const { default: Session } = await import('../../../models/Session');
    const { default: Setup } = await import('../../../models/Setup');
    const { default: Brand } = await import('../../../models/Brand');
    const { default: Webinar } = await import('../../../models/Webinar');
    const { StreamRun } = await import('../../../models/Usage');
    const { ShowPack, ShowPackVersion } = await import('../../../models/ShowPack');
    const { applyLook } = await import('../../packLook');
    const { packFinder } = await import('../packFinder');
    const { sessionPacks } = await import('../sessionPacks');
    const { savePackFromSetup } = await import('../buildPack');
    const { getSessionPacks } = await import('../../../controllers/packLookController');
    const { getRecordingMode } = await import('../../../controllers/recordingModeController');
    const { lookChangeProblem } = await import('../../../utils/packLookRules');
    const { packManifest, restyleScenes } = await import('../../../utils/packRestyle');
    await Promise.all([Session.init(), Setup.init(), Brand.init(), StreamRun.init(), ShowPack.init(), ShowPackVersion.init(), Webinar.init()]);

    const ws = new mongoose.Types.ObjectId(), other = new mongoose.Types.ObjectId();
    const host = new mongoose.Types.ObjectId(), producer = new mongoose.Types.ObjectId(), guest = new mongoose.Types.ObjectId(), stranger = new mongoose.Types.ObjectId();
    const version = (packId: unknown, w: unknown, seq: number, v: string, key: string, manifest: unknown, status = 'active') => ShowPackVersion.create({ packId, workspaceId: w, userId: host, seq, version: v, key, status, manifest, files: [], archiveSha256: '0'.repeat(64), scan: { warnings: [], dropped: [], counts: {}, bytes: 0, files: 0, webgl: false } });

    // The host's workspace: an imported pack with two versions, a turned-off one, a look pack; the producer's own workspace has a pack of the same id.
    const imp = await ShowPack.create({ workspaceId: ws, userId: host, slug: 'night-shift', name: 'Night Shift' });
    await version(imp._id, ws, 1, '1.0.0', KEY1, importManifest('night-shift', '1.0.0'));
    await version(imp._id, ws, 2, '1.1.0', KEY2, importManifest('night-shift', '1.1.0'));
    const off = await ShowPack.create({ workspaceId: ws, userId: host, slug: 'gone-dark', name: 'Gone Dark', status: 'disabled' });
    await version(off._id, ws, 1, '1.0.0', OFF, importManifest('gone-dark', '1.0.0'));
    const lookPack = await ShowPack.create({ workspaceId: ws, userId: host, slug: 'my-look', name: 'My look' });
    await version(lookPack._id, ws, 1, '1.0.0', 'e'.repeat(32), importManifest('my-look', '1.0.0', { contract: 'cue-look-1', slots: {}, look: { base: 'neon-vice', palette: 'dusk', colors: {}, fonts: {}, fields: {} } }));
    const theirs = await ShowPack.create({ workspaceId: other, userId: producer, slug: 'their-pack', name: 'Theirs' });
    await version(theirs._id, other, 1, '1.0.0', FOREIGN, importManifest('their-pack', '1.0.0'));

    // A Neon Vice setup in the host's workspace, on air in a session with a producer from another account.
    const NV = packManifest('neon-vice')!;
    const built = restyleScenes([], NV, {}, 'change').scenes;
    const brand = await Brand.create({ ...NV.brand, userId: host, workspaceId: ws });
    const setup = await Setup.create({ userId: host, workspaceId: ws, name: 'Show', isDefault: true, scenes: built, brandId: brand._id });
    const session = await Session.create({
      userId: host, name: 'Live', date: new Date(), startTime: '15:00', endTime: '16:00', timezone: 'UTC', status: 'active',
      crew: [{ userId: producer, name: 'Pat', role: 'producer' }, { userId: guest, name: 'Gus', role: 'guest' }],
      live: { setupId: setup._id, sceneId: built[0].id, at: Date.now() },
    });
    const sid = String(session._id);
    const live = { live: { sessionId: sid } };
    const scenesOf = async () => ((await Setup.findById(setup._id).lean())?.scenes ?? []) as unknown as Doc[];

    // 1. The finder: own imported pack by version, never another workspace's, a turned-off or a look pack.
    const find = await packFinder(String(ws), ['night-shift', 'their-pack', 'gone-dark', 'my-look']);
    check(find('night-shift')?.version === '1.1.0' && find('night-shift', '1.0.0')?.version === '1.0.0', 'own imported pack found at latest and by version');
    check(!find('their-pack') && !find('gone-dark') && !find('my-look'), 'another workspace\'s, a turned-off and a look pack are not found');

    // 2. Change to the imported pack from the Show panel, off air; scenes in the body are ignored.
    const forged = [{ ...built[0], layers: [{ id: 'evil', type: 'web', name: 'Evil', props: { url: 'https://evil.example' }, pack: { key: 'Evil' } }] }];
    const sw = await applyLook((await Setup.findById(setup._id))!, { mode: 'change', packId: 'night-shift', scenes: forged }, live);
    check(sw.ok && sw.switched, 'switch to an imported pack off air applies', sw);
    const after = await scenesOf();
    const start = after.find((s) => s.pack?.slot === 'startingSoon');
    const liveScene = after.find((s) => s.pack?.slot === 'live');
    check(start?.pack?.id === 'night-shift' && start.pack.version === '1.1.0' && start.layers.length === 1 && start.layers[0].type === 'theme' && start.layers[0].props.key === KEY2, 'Starting soon is the pack\'s theme screen at the latest version\'s key', start);
    check(liveScene?.layers.map((l) => l.type).join() === 'display,person,theme' && liveScene.layers.every((l) => l.pack), 'Live is the game, the host camera and the overlay, all pack-owned', liveScene?.layers);
    check(after.every((s) => s.pack?.id !== 'night-shift' || s.transition?.src === `@pack/${KEY2}/exports/stinger.webm`), 'every pack scene gets the pack\'s stinger video');
    check(!after.some((s) => s.layers.some((l) => l.type === 'web')), 'scenes sent in the body are never used');
    check(after.some((s) => s.pack?.slot === 'ending' && s.pack.id === 'neon-vice') && after.filter((s) => s.pack?.slot === 'liveNoCam').length === 1, 'slots the pack lacks keep their scene; the pack\'s "Live, no camera" is added like "Use" makes it');
    check((await Brand.findById((await Setup.findById(setup._id).lean())?.brandId).lean())?.pack === 'night-shift', 'the kit names the imported pack');

    // 3. The look rules: a theme layer with another key, or a stinger of another key, is not the pack's.
    const find2 = await packFinder(String(ws), ['night-shift', 'neon-vice']);
    const swapKey = after.map((s) => (s.pack?.id === 'night-shift' ? { ...s, layers: s.layers.map((l) => (l.type === 'theme' ? { ...l, props: { ...l.props, key: FOREIGN } } : l)) } : s));
    check(Boolean(lookChangeProblem(after as never, swapKey as never, find2)), 'a theme layer of another key is refused');
    const swapStinger = after.map((s) => (s.pack?.id === 'night-shift' ? { ...s, transition: { ...s.transition, src: `@pack/${FOREIGN}/exports/stinger.webm` } } : s));
    check(Boolean(lookChangeProblem(after as never, swapStinger as never, find2)), 'a stinger of another key is refused');
    const foreignAsk = await applyLook((await Setup.findById(setup._id))!, { mode: 'change', packId: 'their-pack' }, live);
    check(!foreignAsk.ok && foreignAsk.status === 400, 'another workspace\'s imported pack is refused', foreignAsk);

    // 4. A builder pack of the workspace; on air, switching to it asks once, writes nothing, then applies.
    const src = await Setup.create({ userId: host, workspaceId: ws, name: 'Src', scenes: ['Starting soon', 'Live', 'Be right back', 'Ending', 'Offline'].map((name, i) => ({ id: `b${i}`, name, layers: [{ id: `t${i}`, type: 'text', name: 'Title', x: 0, y: 0, w: 50, h: 20, props: { text: name } }] })) });
    const made = await savePackFromSetup({ setup: src, userId: String(host), ws, body: { name: 'Night Run', stinger: { art: 'neonVice.slash' }, style: 'neon', presets: { moments: ['Run it back'], lowerThirds: [], ticker: [] } }, io: { read: async () => null, put: async () => undefined, probe: async () => null } });
    check(made.ok, 'a builder pack is saved', made);
    await StreamRun.create({ egressId: 'eg-switch', userId: host, sessionId: sid, startedAt: new Date() });
    const slug = made.ok ? made.pack.slug : '';
    const ask = await applyLook((await Setup.findById(setup._id))!, { mode: 'change', packId: slug }, live);
    check(!ask.ok && ask.needsConfirm === true, 'a switch to a builder pack on air asks once', ask);
    check((await scenesOf()).every((s) => !s.pack || s.pack.id !== slug), 'nothing written before the confirm');
    const yes = await applyLook((await Setup.findById(setup._id))!, { mode: 'change', packId: slug, confirm: true }, live);
    check(yes.ok && (await scenesOf()).filter((s) => s.pack?.id === slug).length === 5, 'with the confirm every slot is the builder pack\'s', yes);
    const back = await applyLook((await Setup.findById(setup._id))!, { mode: 'change', packId: 'night-shift' }, live);
    check(!back.ok && back.needsConfirm === true, 'a switch to an imported pack on air asks once', back);
    const backYes = await applyLook((await Setup.findById(setup._id))!, { mode: 'change', packId: 'night-shift', confirm: true }, live);
    check(backYes.ok && (await scenesOf()).some((s) => s.pack?.id === 'night-shift'), 'with the confirm the imported pack goes to air', backYes);

    // 5. The session's packs: the host's workspace for a producer from another account.
    const list = await sessionPacks(String(ws), await scenesOf());
    const slugs = list.map((p) => p.slug).sort();
    check(JSON.stringify(slugs) === JSON.stringify(['night-shift', slug].sort()), 'the session lists the workspace\'s builder and imported packs, not turned-off or look packs', slugs);
    check(list.every((p) => p.versions.every((v) => !('scan' in v) && !('files' in v))), 'no scan or file list in the session list');
    const sessionKeys = list.find((p) => p.slug === 'night-shift')?.versions.map((v) => v.key) ?? [];
    check(sessionKeys.length === 1 && sessionKeys[0] === KEY2, 'only the latest version and the one in use', sessionKeys);
    const asProducer = fakeRes();
    await getSessionPacks(req(sid, String(producer)), asProducer.res);
    const got = (asProducer.out.body.packs as Array<{ slug: string }> | undefined)?.map((p) => p.slug).sort();
    check(asProducer.out.status === 200 && JSON.stringify(got) === JSON.stringify(slugs) && !got?.includes('their-pack'), 'a producer from another account gets the host\'s packs, never their own', asProducer.out);
    const asGuest = fakeRes();
    await getSessionPacks(req(sid, String(guest)), asGuest.res);
    check(asGuest.out.status === 403, 'a guest is refused', asGuest.out);
    const asStranger = fakeRes();
    await getSessionPacks(req(sid, String(stranger)), asStranger.res);
    check(asStranger.out.status === 404, 'a stranger gets 404', asStranger.out);

    // 6. Record is host-only in advance: the recording-mode read says so.
    await Webinar.create({ userId: host, sessionId: session._id, recordingPolicy: { hostOnly: true, guestLocal: true, watermark: false } });
    const pr = fakeRes();
    await getRecordingMode(req(sid, String(producer)), pr.res);
    check(pr.out.body.hostOnly === true && pr.out.body.mayRecord === false, 'a producer is told Record is host-only', pr.out.body);
    const hr = fakeRes();
    await getRecordingMode(req(sid, String(host)), hr.res);
    check(hr.out.body.mayRecord === true, 'the host may record', hr.out.body);
    await Webinar.updateOne({ sessionId: session._id }, { $set: { 'recordingPolicy.hostOnly': false } });
    const pr2 = fakeRes();
    await getRecordingMode(req(sid, String(producer)), pr2.res);
    check(pr2.out.body.hostOnly === false && pr2.out.body.mayRecord === true, 'with the policy off the producer may record', pr2.out.body);
  } finally {
    await closeCheckDb();
    redis.kill();
  }
  process.stdout.write(`pack-switch-db: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

void main().catch((error: unknown) => { process.stdout.write(`pack-switch-db crashed: ${(error as Error).stack}\n`); process.exit(1); });
