/**
 * The last imported-pack gaps (docs/THEME_PACKS.md 15), against a real Mongo:
 *
 * - "Use" is built by the server (services/packs/usePack.ts): every scene and
 *   layer tagged, "Live, no camera" included, the chosen palette of the pack's
 *   own on its theme layers, the kit naming the pack; another workspace's
 *   version, a pending one, a turned-off pack and a builder pack are refused
 * - from it, a change to Neon Vice replaces the pack scenes (none added beside
 *   them; "Live, no camera" stays as it was) and a change back restyles all six
 * - palettes: a tune to another of the pack's palettes, an unknown one refused,
 *   an update to a newer version keeps the palette
 * - the lazy repair (services/packs/useRepair.ts): a setup made by the old
 *   browser "Use" is tagged when listed, nothing visible changes, its kit gets
 *   the pack id, then it changes pack cleanly; not for a key of another
 *   workspace or a pack that is off
 * - same-version re-import: refused before anything is stored, and a second
 *   scan of one version cannot be added once the first is
 *
 *   run:   npx tsx src/services/packs/__checks__/pack-use-db.check.ts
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

process.env.MONGODB_URI = checkDbUri('pack-use');
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.EMAIL_MODE = 'outbox';

type Layer = { id: string; type: string; name: string; props: Record<string, unknown>; pack?: { key: string; edited?: boolean } };
type Doc = { id: string; name: string; pack?: { id: string; slot: string; version: string }; layers: Layer[]; transition?: { src?: string } };
const KEY1 = 'a'.repeat(32), KEY2 = 'b'.repeat(32), FOREIGN = 'c'.repeat(32), OFF = 'd'.repeat(32), BUILT = 'e'.repeat(32), PENDING = 'f'.repeat(32);

const importManifest = (id: string, version: string) => ({
  format: 1, id, name: 'Night Shift', version, legal: 'Mine.', contract: 'cue-widget-1', accent: '#FF2D9A', tokens: { ink: '#101018', paper: '#F5F5F5' }, palettes: ['dusk', 'noon'],
  copy: {}, webcam: { x: 1500, y: 700, width: 380, height: 300 }, chatSlot: null, moments: [], lowerThirds: [], ticker: [], css: [], options: {},
  slots: { startingSoon: { entry: 'a.html', overlay: false }, live: { entry: 'b.html', overlay: true }, liveNoCam: { entry: 'c.html', overlay: true }, brb: { entry: 'd.html', overlay: false } },
  stinger: { file: 'exports/stinger.webm', cutAt: 600, ms: 1400 }, fallback: { still: 'plates/still.png' },
});

const themes = (scenes: Doc[]) => scenes.flatMap((s) => s.layers).filter((l) => l.type === 'theme');

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  await openCheckDb('pack-use');
  try {
    const { default: Setup } = await import('../../../models/Setup');
    const { default: Brand } = await import('../../../models/Brand');
    const { ShowPack, ShowPackVersion } = await import('../../../models/ShowPack');
    const { useImportedPack } = await import('../usePack');
    const { repairListed } = await import('../useRepair');
    const { applyLook } = await import('../../packLook');
    const { importPack } = await import('../importPack');
    const { confirmVersion } = await import('../managePacks');
    const { writeStoredZip } = await import('../../../utils/packZip');
    const { importedRestyleManifest } = await import('../../../utils/packImported');
    const { sanitizeBrand } = await import('../../../utils/brandSchema');
    await Promise.all([Setup.init(), Brand.init(), ShowPack.init(), ShowPackVersion.init()]);

    const ws = new mongoose.Types.ObjectId(), other = new mongoose.Types.ObjectId(), user = new mongoose.Types.ObjectId();
    const version = (packId: unknown, w: unknown, seq: number, v: string, key: string, manifest: unknown, status = 'active') => ShowPackVersion.create({ packId, workspaceId: w, userId: user, seq, version: v, key, status, manifest, files: [], archiveSha256: '0'.repeat(64), scan: { warnings: [], dropped: [], counts: {}, bytes: 0, files: 0, webgl: false } });
    const imp = await ShowPack.create({ workspaceId: ws, userId: user, slug: 'night-shift', name: 'Night Shift' });
    const v1 = await version(imp._id, ws, 1, '1.0.0', KEY1, importManifest('night-shift', '1.0.0'));
    const pending = await version(imp._id, ws, 3, '1.2.0', PENDING, importManifest('night-shift', '1.2.0'), 'pending');
    const theirs = await ShowPack.create({ workspaceId: other, userId: user, slug: 'their-pack', name: 'Theirs' });
    const theirV = await version(theirs._id, other, 1, '1.0.0', FOREIGN, importManifest('their-pack', '1.0.0'));
    const off = await ShowPack.create({ workspaceId: ws, userId: user, slug: 'gone-dark', name: 'Gone Dark', status: 'disabled' });
    const offV = await version(off._id, ws, 1, '1.0.0', OFF, importManifest('gone-dark', '1.0.0'));
    const builtPack = await ShowPack.create({ workspaceId: ws, userId: user, slug: 'built-one', name: 'Built', kind: 'built' });
    const builtV = await version(builtPack._id, ws, 1, '1.0.0', BUILT, importManifest('built-one', '1.0.0'));
    const filter = { workspaceId: ws };
    const use = (versionId: unknown, palette?: unknown, extra: Record<string, unknown> = {}) => useImportedPack({ ws, userId: String(user), filter, versionId: String(versionId), palette, name: 'My show', ...extra });
    const scenesOf = async (id: unknown) => ((await Setup.findById(id).lean())?.scenes ?? []) as unknown as Doc[];

    // 1. "Use" built by the server.
    const made = await use(v1._id, 'noon');
    check(made.ok, '"Use" makes a setup', made);
    if (!made.ok) return;
    const used = await scenesOf(made.setup._id);
    check(used.map((s) => s.pack?.slot).join() === 'startingSoon,live,liveNoCam,brb' && used.every((s) => s.pack?.id === 'night-shift' && s.pack.version === '1.0.0'), 'every screen the pack has, "Live, no camera" too, tagged with the pack and version', used.map((s) => s.pack));
    check(used.every((s) => s.layers.every((l) => l.pack && !l.pack.edited)), 'every layer is pack-owned');
    check(themes(used).every((l) => l.props.key === KEY1 && l.props.palette === 'noon'), 'theme layers carry the version key and the chosen palette');
    check(used.every((s) => s.transition?.src === `@pack/${KEY1}/exports/stinger.webm`), 'every scene gets the pack\'s stinger');
    check((await Brand.findById(made.setup.brandId).lean())?.pack === 'night-shift' && String((await Brand.findById(made.setup.brandId).lean())?.workspaceId) === String(ws), 'the kit names the pack and lives in the workspace');
    check(made.setup.name === 'My show' && String(made.setup.workspaceId) === String(ws), 'the setup is named and in the workspace');
    const unknownPal = await use(v1._id, 'evil');
    check(unknownPal.ok && themes(await scenesOf(unknownPal.setup._id)).every((l) => l.props.palette === 'dusk'), 'an unknown palette falls back to the pack\'s first');
    const forged = await use(v1._id, 'dusk', { scenes: [{ id: 'x', name: 'Evil', layers: [{ id: 'e', type: 'web', props: { url: 'https://evil.example' } }] }] });
    check(forged.ok && !(await scenesOf(forged.setup._id)).some((s) => s.layers.some((l) => l.type === 'web')), 'nothing else from the request is used');
    for (const [v, why, status] of [[theirV._id, 'another workspace\'s version', 404], [pending._id, 'a pending version', 404], [offV._id, 'a pack that is off', 403], [builtV._id, 'a builder pack', 400], ['nope', 'a bad id', 404]] as const) {
      const r = await use(v);
      check(!r.ok && r.status === status, `"Use" refuses ${why}`, r);
    }

    // 2. Change to Neon Vice and back.
    const toNv = await applyLook((await Setup.findById(made.setup._id))!, { mode: 'change', packId: 'neon-vice' });
    const nv = await scenesOf(made.setup._id);
    check(toNv.ok && nv.length === 6 && nv.filter((s) => s.pack?.id === 'neon-vice').length === 5, 'Neon Vice replaces the pack scenes and adds only Ending and Offline', nv.map((s) => [s.name, s.pack?.id]));
    check(nv.find((s) => s.pack?.slot === 'liveNoCam')?.pack?.id === 'night-shift' && toNv.ok && toNv.summary?.untouched.join() === 'Live, no camera', '"Live, no camera" is left as it was and listed as not touched', toNv.ok ? toNv.summary : toNv);
    const back = await applyLook((await Setup.findById(made.setup._id))!, { mode: 'change', packId: 'night-shift' });
    const backScenes = await scenesOf(made.setup._id);
    check(back.ok && backScenes.length === 6 && backScenes.filter((s) => s.pack?.id === 'night-shift').length === 4 && backScenes.filter((s) => s.pack?.id === 'neon-vice').length === 2, 'back to Night Shift: its four screens again, no scene added', backScenes.map((s) => [s.name, s.pack?.id]));
    check(themes(backScenes).every((l) => l.props.palette === 'noon'), 'the palette the screens used is kept through a change and back');

    // 3. Palettes.
    const tune = await applyLook((await Setup.findById(made.setup._id))!, { mode: 'tune', packId: 'night-shift', palette: 'dusk' });
    check(tune.ok && !tune.switched && themes(await scenesOf(made.setup._id)).every((l) => l.props.palette === 'dusk'), 'a palette tune recolours every theme layer and is not a switch', tune);
    const badTune = await applyLook((await Setup.findById(made.setup._id))!, { mode: 'tune', packId: 'night-shift', palette: 'evil' });
    check(!badTune.ok && badTune.status === 400, 'an unknown palette is refused', badTune);
    await version(imp._id, ws, 2, '1.1.0', KEY2, importManifest('night-shift', '1.1.0'));
    const upd = await applyLook((await Setup.findById(made.setup._id))!, { mode: 'update', packId: 'night-shift' });
    const updScenes = await scenesOf(made.setup._id);
    check(upd.ok && themes(updScenes).every((l) => l.props.key === KEY2 && l.props.palette === 'dusk') && updScenes.filter((s) => s.pack?.id === 'night-shift').every((s) => s.pack?.version === '1.1.0'), 'an update moves to 1.1.0 and keeps the palette', upd);

    // 4. The lazy repair of a setup made by the old browser "Use".
    const legacyScenes = (key: string, slug: string) => {
      const m = importedRestyleManifest(importManifest(slug, '1.1.0') as never, key)!;
      return m.scenes.map((s) => ({ ...s, id: `pack-${s.pack!.slot}`, pack: undefined, layers: s.layers.map((l) => ({ ...l, pack: undefined, id: l.type === 'theme' ? `pack-${s.pack!.slot}` : l.type === 'display' ? 'game' : 'host-cam' })) }));
    };
    const oldBrand = await Brand.create({ ...sanitizeBrand({ name: 'Night Shift' }), userId: user, workspaceId: ws });
    const legacy = await Setup.create({ userId: user, workspaceId: ws, name: 'Old', scenes: legacyScenes(KEY2, 'night-shift'), brandId: oldBrand._id, scenesRev: 3 });
    const foreignLegacy = await Setup.create({ userId: user, workspaceId: ws, name: 'Foreign', scenes: legacyScenes(FOREIGN, 'their-pack') });
    const offLegacy = await Setup.create({ userId: user, workspaceId: ws, name: 'Off', scenes: legacyScenes(OFF, 'gone-dark') });
    const before = JSON.stringify((await scenesOf(legacy._id)).map((s) => s.layers.map((l) => ({ ...l, pack: undefined }))));
    await repairListed(await Setup.find({ _id: { $in: [legacy._id, foreignLegacy._id, offLegacy._id] } }));
    const fixed = await scenesOf(legacy._id);
    check(fixed.length === 4 && fixed.every((s) => s.pack?.id === 'night-shift' && s.pack.version === '1.1.0' && s.layers.every((l) => l.pack && !l.pack.edited)), 'an old "Use" setup is tagged when listed', fixed.map((s) => s.pack));
    check(JSON.stringify(fixed.map((s) => s.layers.map((l) => ({ ...l, pack: undefined })))) === before, 'nothing visible changes');
    check((await Setup.findById(legacy._id).lean())?.scenesRev === 3, 'the scenes revision is not raised');
    check((await Brand.findById(oldBrand._id).lean())?.pack === 'night-shift', 'its own kit gets the pack id');
    check((await scenesOf(foreignLegacy._id)).every((s) => !s.pack) && (await scenesOf(offLegacy._id)).every((s) => !s.pack), 'a key of another workspace or of a pack that is off is not tagged');
    const legacyNv = await applyLook((await Setup.findById(legacy._id))!, { mode: 'change', packId: 'neon-vice' });
    const legacyScenesNv = await scenesOf(legacy._id);
    check(legacyNv.ok && legacyScenesNv.length === 6 && legacyScenesNv.filter((s) => s.pack?.id === 'neon-vice').length === 5, 'after the repair a change of pack replaces, not adds beside', legacyScenesNv.map((s) => [s.name, s.pack?.id]));
    const unrepaired = await Setup.create({ userId: user, workspaceId: ws, name: 'Unlisted', scenes: legacyScenes(KEY2, 'night-shift') });
    const direct = await applyLook((await Setup.findById(unrepaired._id))!, { mode: 'change', packId: 'neon-vice' });
    check(direct.ok && (await scenesOf(unrepaired._id)).length === 6, 'a look change repairs first, even if the setup was never listed', direct);

    // 5. Same-version re-import.
    const zip = writeStoredZip([
      { path: 'pack.json', data: Buffer.from(JSON.stringify({ format: 1, id: 'night-shift', name: 'Night Shift', version: '1.1.0', slots: { brb: { entry: 'code/a.js' } } })) },
      { path: 'code/a.js', data: Buffer.from('export function mount() { return {}; }') },
    ]);
    const count = await ShowPackVersion.countDocuments({ packId: imp._id });
    const again = await importPack({ buffer: zip, userId: String(user), workspaceId: ws });
    check(!again.ok && again.status === 409 && /Raise the version/.test(again.message), 'a re-import under a version number the pack has is refused', again);
    check((await ShowPackVersion.countDocuments({ packId: imp._id })) === count, 'nothing was stored for it');
    const twin = await version(imp._id, ws, 4, '1.1.0', '9'.repeat(32), importManifest('night-shift', '1.1.0'), 'pending');
    check((await confirmVersion(twin)) === 'taken' && (await ShowPackVersion.findById(twin._id).lean())?.status === 'pending', 'a second scan of an added version cannot be added');
    check((await confirmVersion(pending)) !== 'taken', 'a scan of a new version can be added');
  } finally {
    await closeCheckDb();
    redis.kill();
  }
  process.stdout.write(`pack-use-db: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

void main().catch((error: unknown) => { process.stdout.write(`pack-use-db crashed: ${(error as Error).stack}\n`); process.exit(1); });
