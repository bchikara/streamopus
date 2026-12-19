/**
 * `.cuepack` export of an imported pack and the sweep of imports that expired
 * without "Add" (services/packs/exportPack.ts, sweep.ts; docs/THEME_PACKS.md 10.4).
 *
 *   run:   npx tsx src/services/packs/__checks__/pack-export-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI or :27017); its own database, dropped at the end.
 *          Storage is an in-memory map passed in; nothing is written to R2.
 *
 * Asserts: the export reads only its own workspace's folder and only the hashes its version
 * lists (a file with the same name in another workspace is never used), checks each file's
 * hash, carries no version key or ids, refuses a turned-off or staff-blocked pack and a pending
 * version, and reads back as the same pack. The sweep removes expired pending versions and the
 * packs they leave empty, old pack rows with no version, and old files no version lists; it
 * keeps fresh files, files still listed, other workspaces' listed files and takedown rows.
 */
import { checkDbUri, closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';

process.env.MONGODB_URI = checkDbUri('pack-export');

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};

async function main(): Promise<void> {
  await openCheckDb('pack-export');
  const mongoose = (await import('mongoose')).default;
  const { createHash } = await import('crypto');
  const { ShowPack, ShowPackVersion, PackBlock, PackTakedown } = await import('../../../models/ShowPack');
  const { readPackZip } = await import('../../../utils/packZip');
  const { readManifest } = await import('../../../utils/packManifest');
  const { exportPack } = await import('../exportPack');
  const { sweepPackImports } = await import('../sweep');
  const { GRACE_MS } = await import('../../../utils/packSweepRules');

  const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
  const store = new Map<string, Buffer>();
  const reads: string[] = [];
  const read = async (k: string) => { reads.push(k); return store.get(k) ?? null; };
  const ws = new mongoose.Types.ObjectId(), other = new mongoose.Types.ObjectId(), user = new mongoose.Types.ObjectId();
  const code = Buffer.from('export function mount() { return {}; }');
  const evil = Buffer.from('export function mount() { fetch("/steal"); }');
  store.set(`packs/${ws}/${sha(code)}`, code);
  // Another workspace holds a file under the same path name: it must never be read.
  store.set(`packs/${other}/${sha(evil)}`, evil);
  const manifest = { format: 1, id: 'exp', name: 'Export me', version: '1.0.0', legal: '', contract: 'cue-widget-1', accent: '#FF0000', tokens: {}, palettes: [], copy: {}, webcam: null, chatSlot: null, moments: ['Hey'], lowerThirds: [], ticker: [], css: [], options: {}, slots: { brb: { entry: 'scenes/brb.js', overlay: false } }, stinger: null, fallback: {} };
  const key = 'c'.repeat(32);
  const pack = await ShowPack.create({ workspaceId: ws, userId: user, slug: 'exp', name: 'Export me' });
  const v = await ShowPackVersion.create({ packId: pack._id, workspaceId: ws, userId: user, seq: 1, version: '1.0.0', key, status: 'active', manifest, files: [{ path: 'scenes/brb.js', kind: 'code', mime: 'text/javascript', bytes: code.length, sha256: sha(code) }], archiveSha256: 'd'.repeat(64), scan: {} });

  const r = await exportPack(pack, undefined, read);
  t('an active pack exports', r.ok);
  if (r.ok) {
    const text = r.body.toString('latin1');
    t('reads only its own workspace folder', reads.every((k) => k.startsWith(`packs/${ws}/`)) && reads.length === 1, reads.join(','));
    t('carries no version key, workspace or user id', !text.includes(key) && !text.includes(String(ws)) && !text.includes(String(user)));
    const back = readPackZip(r.body);
    const again = back.ok ? readManifest(back.files) : null;
    t('reads back as the same pack', Boolean(again?.ok && again.manifest.id === 'exp' && again.files.get('scenes/brb.js')?.equals(code)));
    t('the name is id and version', r.name === 'exp-1.0.0.cuepack');
  }
  // A version row pointing at a file it does not have (forged or tampered storage): refused, never substituted.
  store.set(`packs/${ws}/${sha(code)}`, evil);
  const tampered = await exportPack(pack, undefined, read);
  t('a stored file that does not match its hash is refused', !tampered.ok && tampered.status === 409);
  store.set(`packs/${ws}/${sha(code)}`, code);
  const pendingV = await ShowPackVersion.create({ packId: pack._id, workspaceId: ws, userId: user, seq: 2, version: '2.0.0', key: 'e'.repeat(32), status: 'pending', manifest, files: [], archiveSha256: 'f'.repeat(64), scan: {}, pendingUntil: new Date(Date.now() - 60_000) });
  const pend = await exportPack(pack, String(pendingV._id), read);
  t('a pending version is not exported', !pend.ok && pend.status === 404);
  await PackBlock.create({ sha256: sha(code), by: user });
  const blocked = await exportPack(pack, String(v._id), read);
  t('a pack Cue staff blocked is not exported', !blocked.ok && blocked.status === 403);
  await PackBlock.deleteMany({});
  await ShowPack.updateOne({ _id: pack._id }, { $set: { status: 'disabled' } });
  const off = await exportPack(pack, undefined, read);
  t('a pack an admin turned off is not exported', !off.ok && off.status === 403);
  await ShowPack.updateOne({ _id: pack._id }, { $set: { status: 'active' } });

  // Sweep.
  const now = Date.now(), old = new Date(now - GRACE_MS - 60_000);
  const lonely = await ShowPack.create({ workspaceId: ws, userId: user, slug: 'lonely', name: 'Lonely' });
  await ShowPack.collection.updateOne({ _id: lonely._id as InstanceType<typeof mongoose.Types.ObjectId> }, { $set: { createdAt: old } });
  const firstTry = await ShowPack.create({ workspaceId: other, userId: user, slug: 'first', name: 'First' });
  await ShowPackVersion.create({ packId: firstTry._id, workspaceId: other, userId: user, seq: 1, version: '1.0.0', key: '1'.repeat(32), status: 'pending', manifest, files: [], archiveSha256: '2'.repeat(64), scan: {}, pendingUntil: new Date(now - 1000) });
  const freshPack = await ShowPack.create({ workspaceId: ws, userId: user, slug: 'fresh', name: 'Fresh' });
  await PackTakedown.create({ workspaceId: ws, slug: 'gone', name: 'Gone', archiveHashes: [], by: user });
  const orphan = `packs/${ws}/${'9'.repeat(64)}`, young = `packs/${ws}/${'8'.repeat(64)}`, listed = `packs/${ws}/${sha(code)}`, otherOrphan = `packs/${other}/${sha(evil)}`;
  const listing = [{ key: orphan, at: old, size: 1 }, { key: young, at: new Date(now), size: 1 }, { key: listed, at: old, size: 1 }, { key: otherOrphan, at: old, size: 1 }];
  const removed: string[] = [];
  const res = await sweepPackImports(now, { list: async () => listing, remove: async (k: string) => { removed.push(k); return true; } });
  t('expired pending versions are removed (the one of the version 2 scan too)', res.versions === 2 && !(await ShowPackVersion.exists({ status: 'pending' })), JSON.stringify(res));
  t('a first import never added leaves no pack row', !(await ShowPack.exists({ _id: firstTry._id })));
  t('an old pack row with no version is removed', !(await ShowPack.exists({ _id: lonely._id })));
  t('a pack with an active version stays', Boolean(await ShowPack.exists({ _id: pack._id })) && Boolean(await ShowPackVersion.exists({ _id: v._id })));
  t('a pack row made just now stays (an import in progress)', Boolean(await ShowPack.exists({ _id: freshPack._id })));
  t('old files no version lists are removed, in each workspace', removed.includes(orphan) && removed.includes(otherOrphan), removed.join(','));
  t('files still listed and young files stay', !removed.includes(listed) && !removed.includes(young));
  t('takedown rows are never swept', Boolean(await PackTakedown.exists({ slug: 'gone' })));

  await closeCheckDb();
  process.stdout.write(failed ? `\n${failed} pack-export-db check(s) failed\n` : '\nall pack-export-db checks passed\n');
  process.exit(failed ? 1 : 0);
}

main().catch(async (e: Error) => { process.stdout.write(`FAIL ${e.stack}\n`); await closeCheckDb().catch(() => undefined); process.exit(1); });
