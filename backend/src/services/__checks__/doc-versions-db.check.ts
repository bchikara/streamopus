/**
 * Version history and workspace brand kits against a real Mongo (collab-versions, collab-brand-kit).
 *
 *   run:   npx tsx src/services/__checks__/doc-versions-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI or :27017); its own database, dropped at the end.
 *          Nothing is written to storage or Redis.
 *
 * Asserts: a setup's first change keeps the Original; one person's saves within a minute fold
 * into one version, a later save makes a new one, another person's never folds; restoring
 * version 1 writes it back and adds a NEW version (the later ones stay) with its summary;
 * a viewer cannot restore (403), someone outside the workspace cannot even see it (404); a
 * version of another document cannot be restored through this one; the default kit is one per
 * workspace; a kit of another workspace is never used for a setup, even by id; old automatic
 * versions go after the plan's days; named versions are capped by the plan.
 */
import { checkDbUri, closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';

process.env.MONGODB_URI = checkDbUri('doc-versions');

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};

interface Answer { status: number; body: Record<string, unknown> }
function fakeRes(): { res: unknown; out: Answer } {
  const out: Answer = { status: 200, body: {} };
  const res = { status(n: number) { out.status = n; return res; }, json(b: Record<string, unknown>) { out.body = b; return res; } };
  return { res, out };
}

async function main(): Promise<void> {
  await openCheckDb('doc-versions');
  const mongoose = (await import('mongoose')).default;
  const Setup = (await import('../../models/Setup')).default;
  const Brand = (await import('../../models/Brand')).default;
  const { Workspace } = await import('../../models/Workspace');
  const { DocVersion } = await import('../../models/DocVersion');
  const { versionAfterChange, keepDocVersion, thinDoc, GROUP_MS } = await import('../docVersions');
  const { setupRef, setupSnapshot } = await import('../docSnapshots');
  const { kitForSetup, kitInHome, setDefaultKit, defaultKitIn } = await import('../brandKits');
  const ctl = await import('../../controllers/docVersionController');
  type Handler = (req: never, res: never) => Promise<void>;
  const call = async (fn: Handler, user: unknown, params: Record<string, string>, body: unknown = {}): Promise<Answer> => {
    const { res, out } = fakeRes();
    await fn({ user: { userId: String(user) }, params, body, method: 'POST' } as never, res as never);
    return out;
  };

  const [owner, editor, viewer, outsider] = [0, 1, 2, 3].map(() => new mongoose.Types.ObjectId());
  const ws = await Workspace.create({ name: 'Team', ownerId: owner, members: [{ userId: owner, role: 'owner' }, { userId: editor, role: 'editor' }, { userId: viewer, role: 'viewer' }] });
  const other = await Workspace.create({ name: 'Other', ownerId: outsider, members: [{ userId: outsider, role: 'owner' }] });
  const scene = (text: string) => [{ id: 'live', name: 'Live', layers: [{ id: 'lt', type: 'text', name: 'Lower third', x: 0, y: 0, w: 10, h: 10, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: false, flipH: false, flipV: false, volume: 1, muted: false, filters: [], props: { text } }] }];
  const setup = await Setup.create({ userId: owner, workspaceId: ws._id, name: 'Weekly', scenes: scene('v1') });

  // Three saves by the editor, each a minute apart (the clock is moved back instead of waiting).
  for (const text of ['v2', 'v3', 'v4']) {
    const before = setupSnapshot(setup);
    setup.set('scenes', scene(text));
    await setup.save();
    await versionAfterChange(setupRef(setup), before, setupSnapshot(setup), String(editor));
    await DocVersion.updateMany({ docId: setup._id }, { $set: { updatedAt: new Date(Date.now() - GROUP_MS - 1000), createdAt: new Date(Date.now() - GROUP_MS - 1000) } }, { timestamps: false });
  }
  let rows = await DocVersion.find({ docId: setup._id }).sort({ seq: 1 }).lean();
  t('original + three saves = 4 versions', rows.length === 4, String(rows.length));
  t('version 1 is the Original', rows[0].note === 'original');
  t('summary names the text', JSON.stringify(rows[1].summary) === JSON.stringify(['1 scene changed', 'Lower third text']), JSON.stringify(rows[1].summary));

  // Quick saves by one person fold; another person's do not.
  const b1 = setupSnapshot(setup);
  setup.set('scenes', scene('v5')); await setup.save();
  await versionAfterChange(setupRef(setup), b1, setupSnapshot(setup), String(editor));
  const b2 = setupSnapshot(setup);
  setup.set('scenes', scene('v6')); await setup.save();
  await versionAfterChange(setupRef(setup), b2, setupSnapshot(setup), String(editor));
  t('two quick saves by one person fold into one', (await DocVersion.countDocuments({ docId: setup._id })) === 5);
  const b3 = setupSnapshot(setup);
  setup.set('scenes', scene('v7')); await setup.save();
  await versionAfterChange(setupRef(setup), b3, setupSnapshot(setup), String(owner));
  t('another person starts a new version', (await DocVersion.countDocuments({ docId: setup._id })) === 6);

  const v1 = rows[0];
  const params = { kind: 'setup', id: String(setup._id), vid: String(v1._id) };
  t('a viewer reads the history', (await call(ctl.listDocVersions as Handler, viewer, params)).status === 200);
  t('a viewer cannot restore', (await call(ctl.restoreDocVersion as Handler, viewer, params)).status === 403);
  t('an outsider cannot see it', (await call(ctl.restoreDocVersion as Handler, outsider, params)).status === 404);
  const stranger = await Setup.create({ userId: outsider, workspaceId: other._id, name: 'Theirs', scenes: scene('x') });
  const foreign = await keepDocVersion(setupRef(stranger), setupSnapshot(stranger), String(outsider), { auto: false, name: 'Theirs' });
  t('a version of another document cannot be restored here', (await call(ctl.restoreDocVersion as Handler, editor, { ...params, vid: foreign.id })).status === 404);

  const r = await call(ctl.restoreDocVersion as Handler, editor, params);
  t('the editor restores version 1', r.status === 200, JSON.stringify(r.body));
  const now = await Setup.findById(setup._id).lean();
  t('the setup shows version 1 again', JSON.stringify(now?.scenes).includes('"text":"v1"'));
  rows = await DocVersion.find({ docId: setup._id }).sort({ seq: 1 }).lean();
  const last = rows[rows.length - 1];
  t('restore added a new version; nothing was removed', rows.length === 7 && last.note === 'restored' && last.restoredFrom === 1, `${rows.length} ${last.note}`);
  t('the restored version says what changed', last.summary.includes('Lower third text') && last.name === 'Restored from Version 1', `${last.name}: ${last.summary.join(', ')}`);
  const list = await call(ctl.listDocVersions as Handler, editor, params);
  const listed = list.body.versions as Array<{ current: boolean; seq: number }>;
  t('the list marks the restored one as current', listed[0].seq === last.seq && listed[0].current);

  // Brand kits: one default per workspace, never another workspace's.
  const k1 = await Brand.create({ userId: owner, workspaceId: ws._id, name: 'One', colors: {}, fonts: {}, nameTag: 'bar', frame: {}, isDefault: true });
  const k2 = await Brand.create({ userId: owner, workspaceId: ws._id, name: 'Two', colors: {}, fonts: {}, nameTag: 'bar', frame: {} });
  const theirs = await Brand.create({ userId: outsider, workspaceId: other._id, name: 'Theirs', colors: {}, fonts: {}, nameTag: 'bar', frame: {} });
  await setDefaultKit(k2);
  t('one default kit per workspace', (await Brand.countDocuments({ workspaceId: ws._id, isDefault: true })) === 1 && String((await defaultKitIn({ workspaceId: ws._id }))?._id) === String(k2._id));
  t('another workspace\'s kit is refused by id', (await kitInHome(setup, theirs._id)) === null);
  t('a setup naming a foreign kit draws the workspace default', String((await kitForSetup({ userId: owner, workspaceId: ws._id, brandId: theirs._id }))?._id) === String(k2._id));
  t('a setup naming its own kit keeps it', String((await kitForSetup({ userId: owner, workspaceId: ws._id, brandId: k1._id }))?._id) === String(k1._id));

  // Security review 2026-12-10: no pack kits from the REST create, pack kits never the workspace default.
  const User = (await import('../../models/User')).default;
  await User.collection.insertMany([owner, editor, viewer].map((_id) => ({ _id, email: `${String(_id)}@example.test`, name: 'Check', currentWorkspaceId: ws._id })));
  const brandCtl = await import('../../controllers/brandController');
  const made = await call(brandCtl.createBrand as Handler, owner, {}, { name: 'Sneaky', pack: 'neon-vice' });
  const madeRow = await Brand.findById((made.body.brand as { id?: string } | undefined)?.id).lean();
  t('an admin\'s new kit never carries a pack tag', made.status === 201 && Boolean(madeRow) && !madeRow?.pack, JSON.stringify(made.body).slice(0, 120));
  const sneaky = await call(brandCtl.createBrand as Handler, editor, {}, { name: 'Sneaky', pack: 'neon-vice' });
  t('an editor cannot make a kit by calling it a pack', sneaky.status === 403, String(sneaky.status));
  const packFilter = { workspaceId: new mongoose.Types.ObjectId() };
  await Brand.create({ ...packFilter, userId: owner, name: 'Pack look', colors: {}, fonts: {}, nameTag: 'bar', frame: {}, pack: 'neon-vice', isDefault: true });
  t('a pack look is never the workspace default', (await defaultKitIn(packFilter)) === null);

  // Security review 2026-12-10: a webinar host who left the show's workspace picks only their own kits.
  const { webinarKitHome } = await import('../webinarService');
  const { Project } = await import('../../models/Project');
  const show = new mongoose.Types.ObjectId();
  await Project.collection.insertOne({ _id: show, userId: owner, workspaceId: ws._id, name: 'Show' });
  const memberHome = await webinarKitHome({ userId: viewer, projectId: show }, String(viewer));
  t('a member host picks the show workspace\'s kits', String(memberHome.workspaceId) === String(ws._id));
  const leftHome = await webinarKitHome({ userId: outsider, projectId: show }, String(outsider));
  t('a host no longer in it falls back to their own kits', !leftHome.workspaceId && String(leftHome.userId) === String(outsider));

  // The owner has no plan: a trial that ended (read-only), the lowest limits (no free plan since 2026-12-19).
  await mongoose.connection.collection('users').updateOne({ _id: owner }, { $set: { trialEndsAt: new Date(0) } }, { upsert: true });
  // Retention: automatic versions past the plan's days go (owner on Free: 7 days); named stay.
  await DocVersion.collection.updateMany({ docId: setup._id, note: { $ne: 'restored' } }, { $set: { createdAt: new Date(Date.now() - 30 * 86_400_000) } });
  await keepDocVersion(setupRef(setup), setupSnapshot(setup), String(owner), { auto: false, name: 'Keep me' });
  await thinDoc(setupRef(setup));
  t('old automatic versions went, named and recent stayed', (await DocVersion.countDocuments({ docId: setup._id })) === 2, String(await DocVersion.countDocuments({ docId: setup._id })));
  for (let i = 0; i < 10; i++) await DocVersion.create({ kind: 'setup', docId: setup._id, workspaceId: ws._id, authorId: owner, seq: 100 + i, name: `n${i}`, auto: false, snapshot: {}, hash: `h${i}`, summary: [] });
  const capped = await call(ctl.nameCurrentVersion as Handler, owner, { kind: 'setup', id: String(setup._id) }, { name: 'One more' });
  t('named versions capped by the plan', capped.status === 409 && capped.body.code === 'named-limit', JSON.stringify(capped));
}

main()
  .catch((e) => { failed++; process.stdout.write(`FAIL crashed: ${(e as Error).stack}\n`); })
  .finally(async () => {
    await closeCheckDb();
    process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nall passed\n');
    process.exit(failed ? 1 : 0);
  });
