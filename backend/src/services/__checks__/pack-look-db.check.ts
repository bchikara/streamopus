/**
 * Changing a setup's look against a real Mongo (services/packLook.ts applyLook,
 * docs/THEME_PACKS.md section 4):
 *
 * - the request is a choice only: the server builds the scenes from its own
 *   manifest; scenes sent in the body are never used, an unknown pack is refused
 * - a palette change from the Setups tab updates the setup's own pack kit in place
 * - a pack switch from the Show panel off air applies at once, keeps the
 *   creator's logo and own layer, and drops the on-air pin so it goes out
 * - on air: a palette needs no confirm (and cannot change the logo); a pack
 *   switch answers needsConfirm and writes nothing; with confirm it applies
 * - a kit shared with another setup gets a new kit on a pack switch
 * - an update brings the pack scenes to the manifest version
 * - a stale scenes revision from the Setups tab is 409
 * - a setup made in the gallery with no kit gets its tagged pack kit from a tune
 *
 *   run:   npx tsx src/services/__checks__/pack-look-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI's server). Uses its own database
 *          (utils/__checks__/checkDb) and its own throwaway redis-server on a
 *          free port; both are gone at the end.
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

process.env.MONGODB_URI = checkDbUri('pack-look');
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.EMAIL_MODE = 'outbox';

const mine = { rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: false, id: 'mine', type: 'text', name: 'Sponsor', x: 70, y: 80, w: 20, h: 6, props: { text: 'Thanks', size: 3, color: '#ffffff' } };
const logo = '/api/setups/assets/logo.png';
type Doc = { pack?: { id: string; slot: string }; id: string; layers: Array<{ id: string; x: number; type: string; pack?: { key: string } }>; transition?: { art?: string } };

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  await openCheckDb('pack-look');
  try {
    const { default: Session } = await import('../../models/Session');
    const { default: Setup } = await import('../../models/Setup');
    const { default: Brand } = await import('../../models/Brand');
    const { StreamRun } = await import('../../models/Usage');
    const { applyLook } = await import('../packLook');
    const { packManifest, packBrand, restyleScenes } = await import('../../utils/packRestyle');
    await Promise.all([Session.init(), Setup.init(), Brand.init(), StreamRun.init()]);

    // A Neon Vice setup built by the server, with the creator's own layer on Starting soon.
    const NV = packManifest('neon-vice')!;
    const built = restyleScenes([], NV, {}, 'change').scenes.map((s) => (s.pack?.slot === 'startingSoon' ? { ...s, layers: [...s.layers, mine] } : s));
    const userId = new mongoose.Types.ObjectId();
    const brand = await Brand.create({ ...packBrand(NV, 'dusk'), logo, userId });
    const setup = await Setup.create({ userId, name: 'Show', isDefault: true, scenes: built, brandId: brand._id });
    const firstId = built[0].id;
    const session = await Session.create({ userId, name: 'Live', date: new Date(), startTime: '15:00', endTime: '16:00', timezone: 'UTC', status: 'active', live: { setupId: setup._id, sceneId: firstId, at: Date.now(), pinned: { sceneId: firstId, scene: built[0], at: new Date() } } });
    const live = { live: { sessionId: String(session._id) } };
    const scenesOf = async () => ((await Setup.findById(setup._id).lean())?.scenes ?? []) as unknown as Doc[];
    /** The setup put on a pack Cue no longer has, so the next change is a real pack switch. */
    const retire = async () => {
      const s = await Setup.findById(setup._id);
      s!.set('scenes', (s!.scenes as unknown as Doc[]).map((x) => (x.pack ? { ...x, pack: { ...x.pack, id: 'retired-pack' } } : x)));
      s!.markModified('scenes');
      await s!.save();
      await Brand.updateOne({ _id: s!.brandId }, { $set: { pack: 'retired-pack' } });
    };

    // 1. Palette from the Setups tab: the same kit, new colours, scenes untouched.
    const pal = await applyLook(setup, { mode: 'tune', packId: 'neon-vice', palette: 'ultraviolet', scenesRev: 0 });
    check(pal.ok && !pal.switched && pal.brand.id === String(brand._id), 'palette reuses the setup\'s pack kit', pal);
    check((await Brand.findById(brand._id).lean())?.colors.accent === NV.palettes.find((p) => p.id === 'ultraviolet')?.colors.accent, 'palette saved on the kit');
    check(Boolean((await Session.findById(session._id).lean())?.live?.pinned), 'the Setups tab keeps the on-air pin');

    // 2. Stale revision; unknown pack; a forged scenes list in the body is ignored.
    const stale = await applyLook(setup, { mode: 'tune', packId: 'neon-vice', palette: 'dusk', scenesRev: 0 });
    check(!stale.ok && stale.status === 409, 'a stale scenes revision is 409', stale);
    const unknown = await applyLook(setup, { mode: 'change', packId: 'evil-pack' }, live);
    check(!unknown.ok && unknown.status === 400, 'an unknown pack is refused', unknown);
    const forged = [{ ...built[0], layers: [{ ...mine, id: 'evil', type: 'web', props: { url: 'https://evil.example', widget: '' }, pack: { key: 'Sign' } }] }];
    const ignored = await applyLook((await Setup.findById(setup._id))!, { mode: 'tune', packId: 'neon-vice', fields: { channel: '@me' }, scenes: forged }, live);
    const afterForge = await scenesOf();
    check(ignored.ok && !afterForge.some((s) => s.layers.some((l) => l.type === 'web')) && afterForge.some((s) => s.layers.some((l) => l.id === 'mine')), 'scenes sent in the body are never used', afterForge.map((s) => s.layers.map((l) => l.type)));

    // 3. Pack switch from the Show panel, off air: built by the server, logo kept, pin dropped.
    await retire();
    await Session.updateOne({ _id: session._id }, { $set: { show: { rev: 2, ticker: { on: true, text: 'Stay close.', at: 1 }, lastMoment: 'Mission clear' } } });
    const sw = await applyLook((await Setup.findById(setup._id))!, { mode: 'change', packId: 'neon-vice', palette: 'sunburst' }, live);
    check(sw.ok && sw.switched, 'switch off air applies without a confirm', sw);
    const s0 = (await scenesOf()).find((s) => s.pack?.slot === 'startingSoon')!;
    check(s0.pack?.id === 'neon-vice' && s0.transition?.art === 'neonVice.slash' && s0.layers.find((l) => l.id === 'mine')?.x === 70, 'scenes restyled on the server, own layer kept', s0);
    const kitNow = await Brand.findById((await Setup.findById(setup._id).lean())?.brandId).lean();
    check(kitNow?.pack === 'neon-vice' && kitNow.logo === logo, 'Show panel switch keeps the creator\'s logo', kitNow);
    check(!(await Session.findById(session._id).lean())?.live?.pinned, 'the switch goes to air (pin dropped)');
    const showAfter = (await Session.findById(session._id).lean())?.show as { ticker?: { on: boolean; text: string }; lastMoment?: string } | undefined;
    check(showAfter?.ticker?.on === false && showAfter.ticker.text === '' && showAfter.lastMoment === '', 'the switch takes the old pack\'s ticker and moment off air', showAfter);

    // 4. On air: a palette needs no confirm; a pack switch asks, writes nothing, then applies with the confirm.
    await StreamRun.create({ egressId: 'eg-look', userId, sessionId: String(session._id), startedAt: new Date() });
    const palOnAir = await applyLook((await Setup.findById(setup._id))!, { mode: 'tune', packId: 'neon-vice', palette: 'dusk', logo: '/api/setups/assets/other.png' }, live);
    check(palOnAir.ok && !palOnAir.switched && palOnAir.brand.logo === logo, 'a palette on air needs no confirm and the Show panel cannot change the logo', palOnAir);
    await retire();
    const ask = await applyLook((await Setup.findById(setup._id))!, { mode: 'change', packId: 'neon-vice' }, live);
    check(!ask.ok && ask.needsConfirm === true && ask.status === 409, 'switch on air asks for a confirm', ask);
    check((await scenesOf()).every((s) => !s.pack || s.pack.id === 'retired-pack'), 'nothing written before the confirm');
    const yes = await applyLook((await Setup.findById(setup._id))!, { mode: 'change', packId: 'neon-vice', confirm: true }, live);
    check(yes.ok && yes.switched, 'switch on air applies with the confirm', yes);

    // 5. Shared kit: a pack switch makes a new kit, the sister setup keeps its look.
    await retire();
    const sharedKit = (await Setup.findById(setup._id).lean())?.brandId;
    const sister = await Setup.create({ userId, name: 'Sister', isDefault: false, scenes: built, brandId: sharedKit });
    const cur = await Setup.findById(setup._id);
    const split = await applyLook(cur!, { mode: 'change', packId: 'neon-vice', scenesRev: cur!.scenesRev });
    check(split.ok && split.brand.id !== String(sharedKit), 'a shared kit is not restyled under a new pack', split);
    check((await Brand.findById(sharedKit).lean())?.pack === 'retired-pack' && String((await Setup.findById(sister._id).lean())?.brandId) === String(sharedKit), 'the sister setup keeps its kit');

    // 6. Update: the setup on an older version; the server brings it to the manifest's.
    const cur2 = await Setup.findById(setup._id);
    cur2!.set('scenes', (cur2!.scenes as unknown as Doc[]).map((x) => (x.pack ? { ...x, pack: { ...x.pack, version: '0.0.1' } } : x)));
    cur2!.markModified('scenes');
    await cur2!.save();
    const up = await applyLook(cur2!, { mode: 'update', packId: 'neon-vice', scenesRev: cur2!.scenesRev });
    check(up.ok && (await scenesOf()).every((s) => !s.pack || (s.pack as unknown as { version: string }).version === NV.version), 'update brings every pack scene to the manifest version', up);

    // 7. "Use" a pack from the gallery (regression 2026-12-11): the browser makes the setup with no kit, the server
    //    makes the tagged pack kit from the choice; a later tune (the look file's own colours) keeps the palette.
    const UV = NV.palettes.find((p) => p.id === 'ultraviolet')!;
    const bare = await Setup.create({ userId, name: 'Fresh', isDefault: false, scenes: built });
    const made = await applyLook(bare, { mode: 'tune', packId: 'neon-vice', palette: 'ultraviolet', brandName: 'My \u0007show', logo, scenesRev: 0 });
    const madeKit = made.ok ? await Brand.findById(made.brand.id).lean() : null;
    check(made.ok && madeKit?.pack === 'neon-vice' && madeKit.name === 'My  show' && madeKit.logo === logo && madeKit.colors.accent === UV.colors.accent, 'use: the server makes the tagged kit with the palette, name and logo', madeKit);
    const again = await Setup.findById(bare._id);
    const tuned = await applyLook(again!, { mode: 'tune', packId: 'neon-vice', fonts: { heading: 'Oswald' }, scenesRev: again!.scenesRev });
    const tunedKit = tuned.ok ? await Brand.findById(tuned.brand.id).lean() : null;
    check(tuned.ok && made.ok && tuned.brand.id === made.brand.id && tunedKit?.colors.accent === UV.colors.accent && tunedKit?.fonts.heading === 'Oswald' && tunedKit?.name === 'My  show', 'a later tune keeps the creator\'s palette and name', tunedKit);
  } finally {
    await closeCheckDb();
    redis.kill();
  }
  process.stdout.write(`pack-look-db: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

void main().catch((error: unknown) => { process.stdout.write(`pack-look-db crashed: ${(error as Error).stack}\n`); process.exit(1); });
