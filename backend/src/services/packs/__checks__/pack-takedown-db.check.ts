/**
 * Workspace takedowns of imported show packs survive removal (security review 2026-12-03,
 * services/packs/takedown.ts, docs/THEME_PACKS.md 10.2).
 *
 *   run:   npx tsx src/services/packs/__checks__/pack-takedown-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI or :27017); its own database, dropped at the end.
 *          Nothing is written to storage: every import here is refused before files are stored.
 *
 * Asserts: the importer cannot remove a pack an owner or admin turned off (managers can; the
 * importer can while it is on); turning a pack off keeps its id and archive hashes; after the
 * pack is removed, importing the same archive, or other content under the same id, is refused;
 * another workspace is not affected; turning a pack back on clears its takedown; an owner or
 * admin clearing the takedown lets it in again.
 */
import { checkDbUri, closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';

process.env.MONGODB_URI = checkDbUri('pack-takedown');

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};

async function main(): Promise<void> {
  await openCheckDb('pack-takedown');
  const mongoose = (await import('mongoose')).default;
  const { createHash } = await import('crypto');
  const { ShowPack, ShowPackVersion, PackTakedown } = await import('../../../models/ShowPack');
  const { writeStoredZip } = await import('../../../utils/packZip');
  const { importPack } = await import('../importPack');
  const { deletePack, setPackStatus } = await import('../managePacks');
  const { clearTakedown, listTakedowns, mayRemovePack, takenDown } = await import('../takedown');

  t('the importer may remove a pack that is on', mayRemovePack({ manager: false, importer: true, status: 'active' }));
  t('the importer may NOT remove a pack that was turned off', !mayRemovePack({ manager: false, importer: true, status: 'disabled' }));
  t('an owner or admin may remove a turned-off pack', mayRemovePack({ manager: true, importer: false, status: 'disabled' }));
  t('another member may not remove it', !mayRemovePack({ manager: false, importer: false, status: 'active' }));

  const zip = (id: string, code: string) => writeStoredZip([
    { path: 'pack.json', data: Buffer.from(JSON.stringify({ format: 1, id, name: 'Takedown test', version: '1.0.0', slots: { brb: { entry: 'code/a.js' } } })) },
    { path: 'code/a.js', data: Buffer.from(code) },
  ]);
  const original = zip('takedown-test', 'export function mount() { return {}; }');
  const sha = createHash('sha256').update(original).digest('hex');
  const ws = new mongoose.Types.ObjectId();
  const other = new mongoose.Types.ObjectId();
  const importer = new mongoose.Types.ObjectId();
  const admin = String(new mongoose.Types.ObjectId());

  const pack = await ShowPack.create({ workspaceId: ws, userId: importer, slug: 'takedown-test', name: 'Takedown test' });
  await ShowPackVersion.create({ packId: pack._id, workspaceId: ws, userId: importer, seq: 1, version: '1.0.0', key: 'a'.repeat(32), status: 'active', manifest: {}, files: [], archiveSha256: sha, scan: {} });

  await setPackStatus(pack, false, admin);
  const row = await PackTakedown.findOne({ workspaceId: ws, slug: 'takedown-test' }).lean<{ archiveHashes: string[] }>();
  t('turning a pack off keeps its id and archive hashes', Boolean(row?.archiveHashes.includes(sha)));

  await deletePack(pack);
  t('the pack is gone', !(await ShowPack.exists({ _id: pack._id })));
  const same = await importPack({ buffer: original, userId: String(importer), workspaceId: ws });
  t('re-importing the same archive after removal is refused', !same.ok && same.status === 403, same.ok ? 'accepted' : same.message);
  const renamed = await importPack({ buffer: zip('takedown-test', 'export function mount() { return { x: 1 }; }'), userId: String(importer), workspaceId: ws });
  t('other content under the same id is refused', !renamed.ok && renamed.status === 403, renamed.ok ? 'accepted' : renamed.message);
  t('another workspace is not affected', !(await takenDown(other, 'takedown-test', sha)));
  t('nothing was stored for refused imports', (await ShowPackVersion.countDocuments({ workspaceId: ws })) === 0);

  const [listed] = await listTakedowns(ws);
  t('owners and admins see the takedown', listed?.slug === 'takedown-test');
  t('clearing it from another workspace does nothing', !(await clearTakedown(other, listed?.id)));
  t('an owner or admin clears it', await clearTakedown(ws, listed?.id));
  t('after clearing, the pack may come in again', !(await takenDown(ws, 'takedown-test', sha)));

  const again = await ShowPack.create({ workspaceId: ws, userId: importer, slug: 'back-on', name: 'Back on' });
  await setPackStatus(again, false, admin);
  t('a turned-off pack is taken down', await takenDown(ws, 'back-on', 'x'));
  await setPackStatus(again, true, admin);
  t('turning it back on clears the takedown', !(await takenDown(ws, 'back-on', 'x')));
}

main()
  .catch((e: Error) => { failed++; process.stdout.write(`FAIL crashed  ${e.message}\n`); })
  .finally(async () => {
    await closeCheckDb();
    process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nall passed\n');
    process.exit(failed ? 1 : 0);
  });
