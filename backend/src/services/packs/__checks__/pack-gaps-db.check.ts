/**
 * The imported-pack edge cases of docs/THEME_PACKS.md 17, against a real Mongo:
 *
 * - a scene left from an imported pack ("Live, no camera" not touched by a
 *   change to Neon Vice) once that pack is removed, and once it is turned off:
 *   a palette tune, words, an update and a change of pack all pass and leave
 *   that scene exactly as it was; turned back on, a change to the pack
 *   restyles it again
 * - a version lower than one the pack holds is refused at import (nothing
 *   stored) and at "Add to my themes" when a higher one was added after the scan
 * - two "Add to my themes" presses on two scans of one new version at the same
 *   instant: exactly one is added (unique partial index `one_active_version`);
 *   the index itself refuses a second added row of one number, while pending
 *   scans may share it
 *
 *   run:   npx tsx src/services/packs/__checks__/pack-gaps-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI's server). Own database and its own
 *          throwaway redis-server on a free port; both are gone at the end.
 *          Nothing is written to storage.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import mongoose from 'mongoose';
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

process.env.MONGODB_URI = checkDbUri('pack-gaps');
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.EMAIL_MODE = 'outbox';

type Layer = { id: string; type: string; props: Record<string, unknown> };
type Doc = { id: string; name: string; pack?: { id: string; slot: string; version: string }; layers: Layer[] };

const importManifest = (id: string, version: string) => ({
  format: 1, id, name: 'Night Shift', version, legal: 'Mine.', contract: 'cue-widget-1', accent: '#FF2D9A', tokens: { ink: '#101018', paper: '#F5F5F5' }, palettes: ['dusk', 'noon'],
  copy: {}, webcam: { x: 1500, y: 700, width: 380, height: 300 }, chatSlot: null, moments: [], lowerThirds: [], ticker: [], css: [], options: {},
  slots: { startingSoon: { entry: 'a.html', overlay: false }, live: { entry: 'b.html', overlay: true }, liveNoCam: { entry: 'c.html', overlay: true }, brb: { entry: 'd.html', overlay: false } },
  stinger: { file: 'exports/stinger.webm', cutAt: 600, ms: 1400 }, fallback: { still: 'plates/still.png' },
});

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  await openCheckDb('pack-gaps');
  try {
    const { default: Setup } = await import('../../../models/Setup');
    const { default: Brand } = await import('../../../models/Brand');
    const { ShowPack, ShowPackVersion } = await import('../../../models/ShowPack');
    const { useImportedPack } = await import('../usePack');
    const { applyLook } = await import('../../packLook');
    const { importPack } = await import('../importPack');
    const { confirmVersion, deletePack, setPackStatus } = await import('../managePacks');
    const { writeStoredZip } = await import('../../../utils/packZip');
    await Promise.all([Setup.init(), Brand.init(), ShowPack.init(), ShowPackVersion.init()]);

    const ws = new mongoose.Types.ObjectId(), user = new mongoose.Types.ObjectId();
    let keyN = 0;
    const nextKey = () => (++keyN).toString(16).padStart(32, '0');
    const version = (packId: unknown, seq: number, v: string, slug: string, status = 'active') => ShowPackVersion.create({ packId, workspaceId: ws, userId: user, seq, version: v, key: nextKey(), status, manifest: importManifest(slug, v), files: [], archiveSha256: '0'.repeat(64), scan: { warnings: [], dropped: [], counts: {}, bytes: 0, files: 0, webgl: false } });
    const scenesOf = async (id: unknown) => ((await Setup.findById(id).lean())?.scenes ?? []) as unknown as Doc[];
    const leftover = (scenes: Doc[]) => JSON.stringify(scenes.find((s) => s.pack?.slot === 'liveNoCam'));

    /** A setup made from `slug` with "Use", then changed to Neon Vice: its "Live, no camera" keeps the imported pack's tag. */
    async function onNeonVice(slug: string) {
      const pack = await ShowPack.create({ workspaceId: ws, userId: user, slug, name: 'Night Shift' });
      const v = await version(pack._id, 1, '1.0.0', slug);
      const made = await useImportedPack({ ws, userId: String(user), filter: { workspaceId: ws }, versionId: String(v._id), palette: 'noon', name: 'Show' });
      if (!made.ok) throw new Error(made.message);
      const nv = await applyLook((await Setup.findById(made.setup._id))!, { mode: 'change', packId: 'neon-vice' });
      if (!nv.ok) throw new Error(nv.message);
      return { pack, setupId: made.setup._id };
    }

    /** Every kind of look change passes and leaves the leftover scene exactly as it was. */
    async function lookChangesPass(setupId: unknown, why: string): Promise<void> {
      const before = leftover(await scenesOf(setupId));
      check(before.includes('"liveNoCam"'), `${why}: the setup has the leftover scene`);
      const steps: Array<[string, Record<string, unknown>]> = [
        ['a palette tune', { mode: 'tune', packId: 'neon-vice', palette: 'ultraviolet' }],
        ['new words', { mode: 'tune', packId: 'neon-vice', fields: { starting: 'Back soon, mine' } }],
        ['an update', { mode: 'update', packId: 'neon-vice' }],
        ['a change of pack', { mode: 'change', packId: 'signal' }],
      ];
      for (const [name, body] of steps) {
        const r = await applyLook((await Setup.findById(setupId))!, body);
        check(r.ok, `${why}: ${name} passes`, r.ok ? undefined : r.message);
        check(leftover(await scenesOf(setupId)) === before, `${why}: ${name} leaves "Live, no camera" exactly as it was`);
      }
    }

    // 1a. The imported pack is removed.
    const removed = await onNeonVice('night-shift');
    await deletePack(removed.pack);
    await lookChangesPass(removed.setupId, 'pack removed');

    // 1b. The imported pack is turned off, then back on.
    const off = await onNeonVice('night-owl');
    await setPackStatus(off.pack, false, String(user));
    await lookChangesPass(off.setupId, 'pack turned off');
    await setPackStatus((await ShowPack.findById(off.pack._id))!, true, String(user));
    const back = await applyLook((await Setup.findById(off.setupId))!, { mode: 'change', packId: 'night-owl' });
    const backScenes = await scenesOf(off.setupId);
    check(back.ok && backScenes.filter((s) => s.pack?.id === 'night-owl').length === 4, 'turned back on, a change to the pack restyles its scenes again, the leftover included', back.ok ? backScenes.map((s) => [s.name, s.pack?.id]) : back.message);

    // 2. Versions only go up.
    const up = await ShowPack.create({ workspaceId: ws, userId: user, slug: 'up-only', name: 'Up Only' });
    await version(up._id, 1, '1.2.0', 'up-only');
    const lowZip = writeStoredZip([
      { path: 'pack.json', data: Buffer.from(JSON.stringify({ format: 1, id: 'up-only', name: 'Up Only', version: '1.1.9', slots: { brb: { entry: 'code/a.js' } } })) },
      { path: 'code/a.js', data: Buffer.from('export function mount() { return {}; }') },
    ]);
    const count = await ShowPackVersion.countDocuments({ packId: up._id });
    const low = await importPack({ buffer: lowZip, userId: String(user), workspaceId: ws });
    check(!low.ok && low.status === 409 && low.message === 'Up Only 1.1.9 is older than the latest 1.2.0. Raise the version in pack.json and import it again.', 'a lower version is refused at import with the latest named', low);
    check((await ShowPackVersion.countDocuments({ packId: up._id })) === count, 'nothing was stored for it');
    const scanLow = await version(up._id, 2, '1.3.0', 'up-only', 'pending');
    const scanHigh = await version(up._id, 3, '1.4.0', 'up-only', 'pending');
    check((await confirmVersion(scanHigh)) !== 'taken', 'the higher scan is added');
    const late = await confirmVersion(scanLow);
    check(typeof late === 'object' && 'older' in late && late.older === '1.4.0', 'a scan made before a higher version was added cannot be added after it', late);
    check((await ShowPackVersion.findById(scanLow._id).lean())?.status === 'pending', 'and stays a pending scan');

    // 3. Two presses at the same instant on two scans of one new version.
    for (let round = 0; round < 5; round++) {
      const v = `2.${round}.0`;
      const a = await version(up._id, 10 + round * 2, v, 'up-only', 'pending');
      const b = await version(up._id, 11 + round * 2, v, 'up-only', 'pending');
      const [ra, rb] = await Promise.all([confirmVersion(a), confirmVersion(b)]);
      const active = await ShowPackVersion.countDocuments({ packId: up._id, version: v, status: 'active' });
      check(active === 1 && [ra, rb].filter((r) => r === 'taken').length === 1, `round ${round}: exactly one of two simultaneous presses is added, the other answers taken`, { active, ra: typeof ra === 'string' ? ra : 'added', rb: typeof rb === 'string' ? rb : 'added' });
    }
    const twinA = await version(up._id, 30, '3.0.0', 'up-only', 'pending');
    const twinB = await version(up._id, 31, '3.0.0', 'up-only', 'pending');
    check(Boolean(twinA && twinB), 'pending scans may share a number');
    await ShowPackVersion.updateOne({ _id: twinA._id }, { $set: { status: 'active' } });
    const raw = await ShowPackVersion.updateOne({ _id: twinB._id }, { $set: { status: 'active' } }).then(() => 'written', (e: { code?: number }) => e.code);
    check(raw === 11000, 'the index itself refuses a second added row of one number, even past the service checks', raw);
  } finally {
    await closeCheckDb();
    redis.kill();
  }
  process.stdout.write(`pack-gaps-db: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

void main().catch((error: unknown) => { process.stdout.write(`pack-gaps-db crashed: ${(error as Error).stack}\n`); process.exit(1); });
