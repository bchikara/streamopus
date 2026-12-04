/**
 * Changing a setup's look against a real Mongo (services/packLook.ts applyLook,
 * docs/THEME_PACKS.md section 4):
 *
 * - a palette change from the Setups tab updates the setup's own pack kit in place
 * - a pack switch from the Show panel off air applies at once, keeps the
 *   creator's logo, and drops the on-air pin so the restyle goes out
 * - the same switch while a stream runs answers needsConfirm and writes
 *   nothing; with confirm it applies
 * - a kit shared with another setup gets a new kit on a pack switch, so the
 *   sister setup keeps its look
 * - a change to the creator's own layer is refused (what a producer could send)
 * - a stale scenes revision from the Setups tab is 409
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

process.env.MONGODB_URI = checkDbUri('pack-look');
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.EMAIL_MODE = 'outbox';

const base = { rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: false };
const art = (id: string, key: string, x: number) => ({ ...base, id, type: 'widget', name: key, x, y: 10, w: 30, h: 20, props: { kind: 'art', art: 'neonVice.sign', variant: 'dusk', title: 'Hi', subtitle: '', color: '@text' }, pack: { key } });
const mine = { ...base, id: 'mine', type: 'text', name: 'Sponsor', x: 70, y: 80, w: 20, h: 6, props: { text: 'Thanks', size: 3, color: '#ffffff' } };
const scene = (pack: string, x: number) => [{ id: 'sc1', name: 'Starting soon', hotkey: '1', layers: [art('a1', 'Sign', x), mine], transition: { type: 'stinger', ms: 1200, src: '', cutAt: 600, art: 'neonVice.slash' }, pack: { id: pack, slot: 'startingSoon', version: '0.1.0' } }];
const kit = (pack: string, accent: string, logo = '') => ({ name: pack, colors: { accent, primary: '#2DE2E6', background: '#140A26', surface: '#2A1450', text: '#FFF4FA' }, fonts: { heading: 'Bebas Neue', body: 'Space Grotesk' }, nameTag: 'bar', frame: { radius: 16, border: 0, color: '@accent' }, logo, handles: {}, graphics: 'neon', pack });

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  await openCheckDb('pack-look');
  try {
    const { default: Session } = await import('../../models/Session');
    const { default: Setup } = await import('../../models/Setup');
    const { default: Brand } = await import('../../models/Brand');
    const { StreamRun } = await import('../../models/Usage');
    const { applyLook } = await import('../packLook');
    await Promise.all([Session.init(), Setup.init(), Brand.init(), StreamRun.init()]);

    const userId = new mongoose.Types.ObjectId();
    const logo = '/api/setups/assets/logo.png';
    const brand = await Brand.create({ ...kit('neon-vice', '#FF3EA5', logo), userId });
    const setup = await Setup.create({ userId, name: 'Show', isDefault: true, scenes: scene('neon-vice', 8), brandId: brand._id });
    const session = await Session.create({ userId, name: 'Live', date: new Date(), startTime: '15:00', endTime: '16:00', timezone: 'UTC', status: 'active', live: { setupId: setup._id, sceneId: 'sc1', at: Date.now(), pinned: { sceneId: 'sc1', scene: scene('neon-vice', 8)[0], at: new Date() } } });

    // 1. Palette from the Setups tab: the same kit, new colours, nothing else.
    const pal = await applyLook(setup, { scenes: scene('neon-vice', 8), brand: kit('neon-vice', '#9D4DFF', logo), scenesRev: 0 });
    check(pal.ok && !pal.switched && pal.brand.id === String(brand._id), 'palette reuses the setup\'s pack kit', pal);
    check((await Brand.findById(brand._id).lean())?.colors.accent === '#9D4DFF', 'palette saved on the kit');
    check(Boolean((await Session.findById(session._id).lean())?.live?.pinned), 'the Setups tab keeps the on-air pin');

    // 2. Stale revision from the Setups tab.
    const stale = await applyLook(setup, { scenes: scene('neon-vice', 8), brand: kit('neon-vice', '#9D4DFF', logo), scenesRev: 0 });
    check(!stale.ok && stale.status === 409, 'a stale scenes revision is 409', stale);

    // 3. Pack switch from the Show panel, off air: applies, logo kept, pin dropped.
    const sw = await applyLook(setup, { scenes: scene('check-dawn', 12), brand: kit('check-dawn', '#E0B040') }, { live: { sessionId: String(session._id) } });
    check(sw.ok && sw.switched, 'switch off air applies without a confirm', sw);
    const after = await Setup.findById(setup._id).lean();
    const s0 = (after?.scenes as Array<{ pack?: { id: string }; layers: Array<{ id: string; x: number }> }>)[0];
    check(s0.pack?.id === 'check-dawn' && s0.layers.find((l) => l.id === 'a1')?.x === 12, 'setup scenes restyled', s0);
    check(s0.layers.find((l) => l.id === 'mine')?.x === 70, 'own layer kept where the creator put it');
    const kitNow = await Brand.findById(after?.brandId).lean();
    check(kitNow?.pack === 'check-dawn' && kitNow.logo === logo, 'Show panel switch keeps the creator\'s logo', kitNow);
    check(!(await Session.findById(session._id).lean())?.live?.pinned, 'the switch goes to air (pin dropped)');

    // 4. On air: needs a confirm, writes nothing, then applies with it.
    await StreamRun.create({ egressId: 'eg-look', userId, sessionId: String(session._id), startedAt: new Date() });
    const fresh = await Setup.findById(setup._id);
    const ask = await applyLook(fresh!, { scenes: scene('neon-vice', 8), brand: kit('neon-vice', '#FF3EA5') }, { live: { sessionId: String(session._id) } });
    check(!ask.ok && ask.needsConfirm === true && ask.status === 409, 'switch on air asks for a confirm', ask);
    check(((await Setup.findById(setup._id).lean())?.scenes as Array<{ pack?: { id: string } }>)[0].pack?.id === 'check-dawn', 'nothing written before the confirm');
    const palOnAir = await applyLook(fresh!, { scenes: scene('check-dawn', 12), brand: kit('check-dawn', '#111111') }, { live: { sessionId: String(session._id) } });
    check(palOnAir.ok && !palOnAir.switched, 'a palette on air needs no confirm', palOnAir);
    const again = await Setup.findById(setup._id);
    const yes = await applyLook(again!, { scenes: scene('neon-vice', 8), brand: kit('neon-vice', '#FF3EA5'), confirm: true }, { live: { sessionId: String(session._id) } });
    check(yes.ok && yes.switched, 'switch on air applies with the confirm', yes);

    // 5. Shared kit: a pack switch makes a new kit, the sister setup keeps its look.
    const sharedKit = (await Setup.findById(setup._id).lean())?.brandId;
    const sister = await Setup.create({ userId, name: 'Sister', isDefault: false, scenes: scene('neon-vice', 8), brandId: sharedKit });
    const cur = await Setup.findById(setup._id);
    const split = await applyLook(cur!, { scenes: scene('check-dawn', 12), brand: kit('check-dawn', '#E0B040'), scenesRev: cur!.scenesRev });
    check(split.ok && split.brand.id !== String(sharedKit), 'a shared kit is not restyled under a new pack', split);
    check((await Brand.findById(sharedKit).lean())?.pack === 'neon-vice' && String((await Setup.findById(sister._id).lean())?.brandId) === String(sharedKit), 'the sister setup keeps its kit');

    // 6. The creator's own layer cannot be changed through a look change.
    const cur2 = await Setup.findById(setup._id);
    const bad = scene('check-dawn', 12);
    bad[0].layers = bad[0].layers.map((l) => (l.id === 'mine' ? { ...l, x: 5 } : l));
    const refused = await applyLook(cur2!, { scenes: bad, brand: kit('check-dawn', '#E0B040') }, { live: { sessionId: String(session._id) } });
    check(!refused.ok && refused.status === 400, 'a change to the creator\'s layer is refused', refused);
  } finally {
    await closeCheckDb();
    redis.kill();
  }
  process.stdout.write(`pack-look-db: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

void main().catch((error: unknown) => { process.stdout.write(`pack-look-db crashed: ${(error as Error).stack}\n`); process.exit(1); });
