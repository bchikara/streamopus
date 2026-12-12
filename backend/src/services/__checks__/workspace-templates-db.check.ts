/**
 * The workspace templates library against a real Mongo (collab-templates).
 *
 *   run:   npx tsx src/services/__checks__/workspace-templates-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI or :27017); its own database, dropped at the end.
 *          Nothing is written to storage or Redis.
 *
 * Asserts: an editor shares a copy of their own setup, scene and edit templates (the private one
 * stays; uploaded sounds are left out of the shared look); every member sees the shared ones in the
 * library and in the pickers (GET /api/templates, GET /api/edit-templates), someone outside the
 * workspace never does; a viewer cannot share (403); nobody can share someone else's template (404);
 * another editor cannot remove it (403), the owner/admin can, and the maker can remove their own;
 * private templates are never removed through the library; an unknown kind or an operator id is 404;
 * each share and removal is one activity line; a maker downgraded to viewer or removed from the
 * workspace can no longer change or delete their shared copy, through the library or the
 * private-template routes (security review 2026-12-11).
 */
import { checkDbUri, closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';

process.env.MONGODB_URI = checkDbUri('workspace-templates');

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

const SCENE = { id: 's1', name: 'Main', layers: [{ id: 'l1', type: 'grid', name: 'Grid', x: 0, y: 0, w: 100, h: 100, props: {} }] };

async function main(): Promise<void> {
  await openCheckDb('workspace-templates');
  const mongoose = (await import('mongoose')).default;
  const Template = (await import('../../models/Template')).default;
  const { EditTemplate } = await import('../../models/EditTemplate');
  const { Workspace } = await import('../../models/Workspace');
  const User = (await import('../../models/User')).default;
  const { Activity } = await import('../../models/Activity');
  const lib = await import('../../controllers/workspaceTemplateController');
  const own = await import('../../controllers/templateController');
  const edits = await import('../../controllers/editTemplateController');
  type Handler = (req: never, res: never) => Promise<void>;
  const call = async (fn: Handler, user: unknown, params: Record<string, string> = {}, body: unknown = {}, query: Record<string, string> = {}): Promise<Answer> => {
    const { res, out } = fakeRes();
    await fn({ user: { userId: String(user) }, params, body, query, method: 'POST' } as never, res as never);
    return out;
  };
  const id = () => new mongoose.Types.ObjectId();
  const [owner, editor, editor2, viewer, outsider] = [id(), id(), id(), id(), id()];
  const ws = await Workspace.create({ name: 'Team', ownerId: owner, members: [{ userId: owner, role: 'owner' }, { userId: editor, role: 'editor' }, { userId: editor2, role: 'editor' }, { userId: viewer, role: 'viewer' }] });
  const other = await Workspace.create({ name: 'Other', ownerId: outsider, members: [{ userId: outsider, role: 'owner' }] });
  await User.collection.insertMany([owner, editor, editor2, viewer].map((_id) => ({ _id, email: `${String(_id)}@example.test`, name: `P${String(_id).slice(-3)}`, currentWorkspaceId: ws._id })));
  await User.collection.insertOne({ _id: outsider, email: 'out@example.test', name: 'Out', currentWorkspaceId: other._id });

  const setupT = await Template.create({ userId: editor, kind: 'setup', name: 'Weekly show', scenes: [SCENE] });
  const sceneT = await Template.create({ userId: editor, kind: 'scene', name: 'Intro', scenes: [SCENE] });
  const editT = await EditTemplate.create({ userId: editor, projectId: null, name: 'Clean look', look: { v: 1, sounds: [{ role: 'intro', src: '/api/setups/assets/0123abcd-0123-4567-89ab-0123456789ab.mp3', name: 'Mine', start: 0, end: 4, volume: 1 }, { role: 'bed', src: 'https://cdn.example.test/m.mp3', name: 'Bed', start: 0, end: 30, volume: 0.4 }] } });

  const shared: Record<string, string> = {};
  for (const [kind, row] of [['setup', setupT], ['scene', sceneT], ['edit', editT]] as const) {
    const r = await call(lib.postShare, editor, {}, { kind, id: String(row._id) });
    t(`editor shares their ${kind} template (201)`, r.status === 201, JSON.stringify(r.body).slice(0, 160));
    shared[kind] = String((r.body.template as { id: string }).id);
  }
  t('the private ones stay', (await Template.countDocuments({ userId: editor, workspaceId: null })) === 2 && (await EditTemplate.countDocuments({ userId: editor, workspaceId: null })) === 1);
  const sharedLook = (await EditTemplate.findById(shared.edit).lean<{ look: { sounds?: Array<{ src: string }> } }>())?.look;
  t('uploaded sounds are left out of the shared look', (sharedLook?.sounds ?? []).map((s) => s.src).join() === 'https://cdn.example.test/m.mp3', JSON.stringify(sharedLook));

  const seen = await call(lib.getLibrary, viewer);
  const items = (seen.body.shared as Array<{ kind: string; mine: boolean; by: { name: string } }>) ?? [];
  t('every member sees the library', seen.status === 200 && items.length === 3 && items.every((x) => !x.mine) && seen.body.canShare === false && seen.body.canManage === false);
  const pick = await call(own.listTemplates, editor2);
  t('shared setups and scenes appear in the pickers', ((pick.body.templates as Array<{ shared: boolean }>) ?? []).filter((x) => x.shared).length === 2);
  const editPick = await call(edits.listEditTemplates, editor2);
  t('shared edit looks appear in the editor', ((editPick.body.templates as Array<{ id: string; shared: boolean }>) ?? []).some((x) => x.id === shared.edit && x.shared));
  const outside = await call(lib.getLibrary, outsider);
  t('someone outside never sees them', (outside.body.shared as unknown[]).length === 0 && ((await call(own.listTemplates, outsider)).body.templates as unknown[]).length === 0);

  t('a viewer cannot share (403)', (await call(lib.postShare, viewer, {}, { kind: 'setup', id: String(setupT._id) })).status === 403);
  t('nobody shares someone else\'s template (404)', (await call(lib.postShare, editor2, {}, { kind: 'setup', id: String(setupT._id) })).status === 404);
  t('a shared copy cannot be shared again (404)', (await call(lib.postShare, editor, {}, { kind: 'setup', id: shared.setup })).status === 404);
  t('unknown kind or an operator id is 404', (await call(lib.postShare, editor, {}, { kind: 'x', id: String(setupT._id) })).status === 404 && (await call(lib.postShare, editor, {}, { kind: 'setup', id: { $ne: null } })).status === 404);

  t('another editor cannot remove it (403)', (await call(lib.deleteShared, editor2, { kind: 'setup', id: shared.setup })).status === 403);
  t('the outsider cannot reach it (404)', (await call(lib.deleteShared, outsider, { kind: 'setup', id: shared.setup })).status === 404);
  t('the owner removes it', (await call(lib.deleteShared, owner, { kind: 'setup', id: shared.setup })).status === 200 && !(await Template.findById(shared.setup)));
  t('the maker removes their own', (await call(lib.deleteShared, editor, { kind: 'edit', id: shared.edit })).status === 200);
  t('a private template is never removed through the library (404)', (await call(lib.deleteShared, owner, { kind: 'scene', id: String(sceneT._id) })).status === 404 && Boolean(await Template.findById(sceneT._id)));
  t('the kind must match (404)', (await call(lib.deleteShared, owner, { kind: 'setup', id: shared.scene })).status === 404);
  // Security review 2026-12-11: a member removed or downgraded cannot change or delete the copies they shared.
  const again = await call(lib.postShare, editor, {}, { kind: 'scene', id: String(sceneT._id) });
  const scene2 = String((again.body.template as { id: string }).id);
  const edit2 = String(((await call(lib.postShare, editor, {}, { kind: 'edit', id: String(editT._id) })).body.template as { id: string }).id);
  await Workspace.updateOne({ _id: ws._id, 'members.userId': editor }, { $set: { 'members.$.role': 'viewer' } });
  t('a maker downgraded to viewer cannot remove their shared copy (403)', (await call(lib.deleteShared, editor, { kind: 'scene', id: scene2 })).status === 403);
  t('the private-template routes never reach a shared copy', (await call(own.deleteTemplate, editor, { id: scene2 })).status === 404
    && (await call(edits.deleteEditTemplate, editor, { id: edit2 })).status === 404
    && (await call(edits.updateEditTemplate, editor, { id: edit2 }, { name: 'Hijacked' })).status === 404);
  await Workspace.updateOne({ _id: ws._id }, { $pull: { members: { userId: editor } } });
  t('a removed member cannot remove it either (404)', (await call(lib.deleteShared, editor, { kind: 'edit', id: edit2 })).status === 404);
  t('the shared copies are untouched', Boolean(await Template.findById(scene2)) && (await EditTemplate.findById(edit2).lean<{ name: string }>())?.name === 'Clean look');
  t('the owner can still remove them', (await call(lib.deleteShared, owner, { kind: 'scene', id: scene2 })).status === 200 && (await call(lib.deleteShared, owner, { kind: 'edit', id: edit2 })).status === 200);
  // The log is written without waiting (services/activity.ts recordActivity): wait until all nine lines are there, up to 10 s.
  let lines: Array<{ action: string }> = [];
  for (let i = 0; i < 50; i++) {
    lines = await Activity.find({ workspaceId: ws._id }).lean<Array<{ action: string }>>();
    if (lines.filter((l) => l.action.startsWith('template.')).length >= 9) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  t('shares and removals are in the activity log', lines.filter((l) => l.action === 'template.shared').length === 5 && lines.filter((l) => l.action === 'template.removed').length === 4, lines.map((l) => l.action).join());
}

main()
  .catch((e: Error) => { failed++; process.stdout.write(`FAIL crashed  ${e.stack ?? e.message}\n`); })
  .finally(async () => {
    await closeCheckDb();
    process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nall passed\n');
    process.exit(failed ? 1 : 0);
  });
