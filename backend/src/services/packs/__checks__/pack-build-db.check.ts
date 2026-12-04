/**
 * "Save as pack" against a real Mongo (services/packs/buildPack.ts,
 * buildMedia.ts, packFinder.ts, setupLayers.ts; docs/THEME_PACKS.md 13).
 *
 *   run:   npx tsx src/services/packs/__checks__/pack-build-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI's server); its own database, dropped at the end.
 *          Storage is an in-memory map passed in; nothing is written to R2.
 *
 * Asserts: the scenes come from the saved setup, never the request; scene
 * uploads become the pack's own files (typed by content, SVG cleaned) stored
 * under this workspace; a re-save is the next version and reuses files by
 * hash; a file of another workspace's pack, a web link, a web page layer, an
 * oversized or mistyped file are refused; an imported pack never takes a
 * builder version; a pack an admin turned off takes no new version; the
 * look finder finds builder packs of the setup's own workspace only; a setup
 * save drops pack files of another workspace.
 */
import { checkDbUri, closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';

process.env.MONGODB_URI = checkDbUri('pack-build');

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};

const UUID = (n: number) => `${String(n).repeat(8)}-1111-2222-3333-444444444444`;

async function main(): Promise<void> {
  await openCheckDb('pack-build');
  const mongoose = (await import('mongoose')).default;
  const { createHash } = await import('crypto');
  const Setup = (await import('../../../models/Setup')).default;
  const { ShowPack, ShowPackVersion } = await import('../../../models/ShowPack');
  const { savePackFromSetup } = await import('../buildPack');
  const { packFinder } = await import('../packFinder');
  const { keepOwnPackRefs } = await import('../setupLayers');
  const { KEY_PREFIX } = await import('../../setupAssets');
  type Io = import('../buildMedia').BuildIo;

  const store = new Map<string, Buffer>();
  const io: Io = { read: async (k, max) => { const b = store.get(k); return b && b.length <= max ? b : null; }, put: async (k, d) => { store.set(k, d); }, probe: async () => null };
  const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(32)]);
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="5" height="5" onload="x()"/></svg>');
  store.set(`${KEY_PREFIX}${UUID(1)}.png`, png);
  store.set(`${KEY_PREFIX}${UUID(2)}.svg`, svg);
  store.set(`${KEY_PREFIX}${UUID(3)}.png`, Buffer.from('not a picture at all, just text pretending'));
  store.set(`${KEY_PREFIX}${UUID(4)}.png`, Buffer.alloc(16 * 1024 * 1024, 1));

  const ws = new mongoose.Types.ObjectId(), other = new mongoose.Types.ObjectId(), user = new mongoose.Types.ObjectId();
  const L = (type: string, name: string, props: Record<string, unknown> = {}) => ({ id: `l${Math.random().toString(36).slice(2, 10)}`, type, name, x: 0, y: 0, w: 50, h: 50, props });
  const scenes = (extra: Record<string, unknown> = {}) => ['Starting soon', 'Live', 'Be right back', 'Ending', 'Offline'].map((name, i) => ({
    id: `s${i}`, name, layers: [L('color', 'Back', { color: '@background' }), L('text', 'Title', { text: name }), ...(i === 0 ? [L('image', 'Art', { src: `/api/setups/assets/${UUID(1)}.png` }), L('image', 'Logo art', { src: `/api/setups/assets/${UUID(2)}.svg` })] : []), ...((extra[name] as unknown[]) ?? [])],
  }));
  const setup = await Setup.create({ userId: user, workspaceId: ws, name: 'Mine', scenes: scenes() });
  const ask = { name: 'Night Run', stinger: { art: 'neonVice.slash' }, style: 'neon', scenes: [{ id: 'forged', name: 'X', layers: [L('web', 'Evil', { url: 'https://evil.example' })] }] };

  const first = await savePackFromSetup({ setup, userId: String(user), ws, body: ask, io });
  t('a pack is made from the setup', first.ok && first.isNew && first.version.version === '1.0.0', first.ok ? '' : first.message);
  if (!first.ok) throw new Error('stop');
  const m = first.version.manifest;
  const json = JSON.stringify(m);
  t('scenes come from the setup, not the request', !json.includes('evil.example') && m.build?.scenes.length === 5 && m.build.scenes[0].name === 'Starting soon');
  t('uploads became the pack\'s own files', first.version.files.length === 2 && m.build!.scenes[0].layers.filter((l) => String(l.props.src).startsWith(`@pack/${first.version.key}/assets/`)).length === 2);
  const svgRow = first.version.files.find((f) => f.kind === 'image' && f.mime === 'image/svg+xml');
  const storedSvg = svgRow ? store.get(`packs/${ws}/${svgRow.sha256}`)?.toString('utf8') ?? '' : '';
  t('an SVG is stored cleaned, under this workspace', Boolean(storedSvg) && !/script|onload/i.test(storedSvg) && svgRow?.sha256 === sha(Buffer.from(storedSvg)));
  t('the pack row is a built pack that remembers its setup', (await ShowPack.findById(first.pack._id))?.kind === 'built' && String(first.pack.sourceSetupId) === String(setup._id));

  const second = await savePackFromSetup({ setup, userId: String(user), ws, body: { ...ask, packId: String(first.pack._id) }, io });
  t('saving again is the next version, same files by hash', second.ok && !second.isNew && second.version.version === '1.1.0' && second.version.key !== first.version.key && second.version.files.map((f) => f.sha256).sort().join() === first.version.files.map((f) => f.sha256).sort().join());

  const refuse = async (name: string, extra: Record<string, unknown>, body: Record<string, unknown> = ask) => {
    const s = await Setup.create({ userId: user, workspaceId: ws, name: 'Bad', scenes: scenes(extra) });
    const r = await savePackFromSetup({ setup: s, userId: String(user), ws, body, io });
    t(name, !r.ok, r.ok ? 'saved' : r.message);
  };
  const foreign = await ShowPack.create({ workspaceId: other, userId: user, slug: 'theirs', name: 'Theirs', kind: 'built' });
  const theirKey = 'f'.repeat(32);
  await ShowPackVersion.create({ packId: foreign._id, workspaceId: other, userId: user, seq: 1, version: '1.0.0', key: theirKey, status: 'active', manifest: { id: 'theirs' }, files: [{ path: 'assets/x.png', kind: 'image', mime: 'image/png', bytes: 10, sha256: sha(png) }], archiveSha256: '0'.repeat(64), scan: {} });
  await refuse('a file of another workspace\'s pack is refused', { Live: [L('image', 'Theirs', { src: `@pack/${theirKey}/assets/x.png` })] });
  await refuse('a web link is refused', { Live: [L('image', 'Linked', { src: 'https://example.com/a.png' })] });
  await refuse('a web page layer is refused', { Ending: [L('web', 'Page', { url: 'https://example.com' })] });
  await refuse('a file that is not what its name says is refused', { Live: [L('image', 'Fake', { src: `/api/setups/assets/${UUID(3)}.png` })] });
  await refuse('a file over 15 MB is refused', { Live: [L('image', 'Huge', { src: `/api/setups/assets/${UUID(4)}.png` })] });

  // Limits before reading (security review 2026-12-04): a counting store that never hands out more than asked.
  const { PACK_LIMITS } = await import('../../../utils/packZip');
  const counted = { reads: 0, bytes: 0 };
  const countingIo: Io = { ...io, read: async (k, max) => { counted.reads++; const b = store.get(k); if (!b || b.length > max) return null; counted.bytes += b.length; return b; } };
  const uuidN = (n: number) => `${n.toString(16).padStart(8, '0')}-1111-2222-3333-444444444444`;
  const many = Array.from({ length: 7 }, (_, s) => L('slideshow', `Slides ${s}`, { srcs: Array.from({ length: 60 }, (_, i) => `/api/setups/assets/${uuidN(1000 + s * 60 + i)}.png`).join('|') }));
  const manySetup = await Setup.create({ userId: user, workspaceId: ws, name: 'Many', scenes: scenes({ Live: many }) });
  const tooMany = await savePackFromSetup({ setup: manySetup, userId: String(user), ws, body: ask, io: countingIo });
  t('a pack over the file count is refused before any file is read', !tooMany.ok && /up to 400 files/.test(tooMany.message) && counted.reads === 0, JSON.stringify({ counted, m: tooMany.ok ? '' : tooMany.message }));
  const big = Buffer.concat([png, Buffer.alloc(14 * 1024 * 1024 - png.length, 7)]);
  const bigRefs = Array.from({ length: 6 }, (_, i) => { const name = `${uuidN(5000 + i)}.png`; store.set(`${KEY_PREFIX}${name}`, Buffer.concat([big, Buffer.from([i])])); return name; });
  const bigSetup = await Setup.create({ userId: user, workspaceId: ws, name: 'Big', scenes: scenes({ Live: bigRefs.map((n, i) => L('image', `Big ${i}`, { src: `/api/setups/assets/${n}` })) }) });
  counted.reads = 0; counted.bytes = 0;
  const tooBig = await savePackFromSetup({ setup: bigSetup, userId: String(user), ws, body: ask, io: countingIo });
  t('a pack over the byte limit stops at the budget', !tooBig.ok && /up to 50 MB/.test(tooBig.message) && counted.bytes <= PACK_LIMITS.maxTotalBytes && counted.reads <= 6, JSON.stringify({ counted, m: tooBig.ok ? '' : tooBig.message }));
  for (const n of bigRefs) store.delete(`${KEY_PREFIX}${n}`);
  await refuse('a picture cannot be the stinger', {}, { ...ask, stinger: { src: `/api/setups/assets/${UUID(1)}.png` } });
  await refuse('the same scene cannot fill two screens', {}, { ...ask, slots: { live: 's0' } });
  const imported = await ShowPack.create({ workspaceId: ws, userId: user, slug: 'imp', name: 'Imported' });
  const onImported = await savePackFromSetup({ setup, userId: String(user), ws, body: { ...ask, packId: String(imported._id) }, io });
  t('an imported pack never takes a builder version', !onImported.ok && onImported.status === 409);
  const otherWsPack = await savePackFromSetup({ setup, userId: String(user), ws, body: { ...ask, packId: String(foreign._id) }, io });
  t('another workspace\'s pack is not found', !otherWsPack.ok && otherWsPack.status === 404);
  await ShowPack.updateOne({ _id: first.pack._id }, { $set: { status: 'disabled' } });
  const off = await savePackFromSetup({ setup, userId: String(user), ws, body: { ...ask, packId: String(first.pack._id) }, io });
  t('a pack an admin turned off takes no new version', !off.ok && off.status === 403);
  const findOff = await packFinder(ws, [first.pack.slug]);
  const { recordTakedown } = await import('../takedown');
  await recordTakedown((await ShowPack.findById(first.pack._id))!, String(user));
  const resaved = await savePackFromSetup({ setup, userId: String(user), ws, body: { ...ask, name: 'Another name' }, io });
  t('the same scenes saved as a new pack after a takedown are refused', !resaved.ok && resaved.status === 403, resaved.ok ? resaved.pack.slug : resaved.message);
  const { PackTakedown } = await import('../../../models/ShowPack');
  await PackTakedown.deleteMany({ workspaceId: ws });
  t('a turned-off pack is not found for a look change', !findOff(first.pack.slug));
  await ShowPack.updateOne({ _id: first.pack._id }, { $set: { status: 'active' } });

  const find = await packFinder(ws, [first.pack.slug, 'neon-vice']);
  t('the finder finds the latest and each version', find(first.pack.slug)?.version === '1.1.0' && find(first.pack.slug, '1.0.0')?.version === '1.0.0' && find('neon-vice')?.id === 'neon-vice');
  const elsewhere = await packFinder(other, [first.pack.slug]);
  t('another workspace does not find it', !elsewhere(first.pack.slug));

  const own = `@pack/${first.version.key}/${first.version.files[0].path}`;
  const kept = await keepOwnPackRefs([{ id: 'a', name: 'A', layers: [L('image', 'Mine', { src: own }), L('image', 'Theirs', { src: `@pack/${theirKey}/assets/x.png` }), L('slideshow', 'Show', { srcs: `${own}|@pack/${theirKey}/assets/x.png` })] }] as never, ws);
  const props = kept[0].layers.map((l) => l.props);
  t('a setup keeps its own pack files and drops another workspace\'s', props[0].src === own && props[1].src === '' && props[2].srcs === own, JSON.stringify(props));

  await closeCheckDb();
  process.stdout.write(failed ? `\n${failed} pack-build-db check(s) failed\n` : '\nall pack-build-db checks passed\n');
  process.exit(failed ? 1 : 0);
}

main().catch(async (e: Error) => { process.stdout.write(`FAIL ${e.stack}\n`); await closeCheckDb().catch(() => undefined); process.exit(1); });
