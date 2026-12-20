/**
 * Co-editors see comments (services/review/ownerStreams.ts, services/review/access.ts
 * 'team', controllers/commentController.ts, socket/handlers/commentWatchHandlers.ts):
 * the comment routes and the live push follow the edit room's access check.
 * - an editor and a viewer of the edit's workspace read its comments; someone
 *   outside gets 404 (REST and watch)
 * - a viewer comments (internal too) but cannot resolve (403) or delete a
 *   teammate's comment (403); deletes their own; an editor resolves
 * - teammates are pushed each new comment; an internal one reaches the team
 *   and never the review-link guest
 * - removed from the workspace: the next re-check takes the watch away
 *   (`comments:gone`) and REST answers 404
 *
 *   run (from backend/):  npx tsx src/services/review/__checks__/review-team-db.check.ts
 *   needs: CHECK_MONGO_URI, redis-server on the PATH.
 */
import mongoose from 'mongoose';
import { finish } from '../../publicApi/__checks__/harness';
import { call, check, listen, makeLink, pause, seen, startReview, watch } from './reviewHarness';

type Row = { id: string; body: string; canResolve: boolean; internal?: boolean };
const oid = () => new mongoose.Types.ObjectId();

async function team(owner: string, project: mongoose.Types.ObjectId): Promise<{ editor: string; viewer: string; editorToken: string; viewerToken: string; ws: mongoose.Types.ObjectId }> {
  const User = (await import('../../../models/User')).default;
  const { Workspace } = await import('../../../models/Workspace');
  const { Project } = await import('../../../models/Project');
  const { generateAccessToken } = await import('../../../utils/jwt');
  const [editor, viewer, ws] = [oid(), oid(), oid()];
  await User.collection.insertMany([
    { _id: editor, name: 'Maya Editor', email: 'maya@example.test', tokenVersion: 0, provider: 'local' },
    { _id: viewer, name: 'Vic Viewer', email: 'vic@example.test', tokenVersion: 0, provider: 'local' },
  ]);
  const ownerId = new mongoose.Types.ObjectId(owner);
  await Workspace.collection.insertOne({ _id: ws, name: 'Team', ownerId, members: [{ userId: ownerId, role: 'owner' }, { userId: editor, role: 'editor' }, { userId: viewer, role: 'viewer' }] });
  await Project.collection.updateOne({ _id: project }, { $set: { workspaceId: ws } });
  const users = await User.find({ _id: { $in: [editor, viewer] } });
  const tok = (id: mongoose.Types.ObjectId) => generateAccessToken(users.find((u) => String(u._id) === String(id)) as InstanceType<typeof User>);
  return { editor: String(editor), viewer: String(viewer), editorToken: tok(editor), viewerToken: tok(viewer), ws };
}

async function main(): Promise<void> {
  const h = await startReview('review-team');
  const { f, port } = h;
  const m = await team(f.owner, f.project);
  const q = `/api/comments?edit=${f.edit}`;
  const link = await makeLink(h, { kind: 'export', id: f.newExport });

  const ed = await listen(port, { token: m.editorToken });
  const vw = await listen(port, { token: m.viewerToken });
  const out = await listen(port, { token: f.outsiderToken });
  const guest = await listen(port, { review: link.token });
  check((await watch(ed, { edit: f.edit })).ok === true && (await watch(vw, { edit: f.edit })).ok === true, 'editor and viewer watch the edit');
  check((await watch(out, { edit: f.edit })).ok === false, 'an outsider cannot watch');
  check((await call(port, 'GET', q, { as: m.viewerToken })).status === 200 && (await call(port, 'GET', q, { as: m.editorToken })).status === 200, 'teammates read the comments');
  check((await call(port, 'GET', q, { as: f.outsiderToken })).status === 404, 'an outsider gets 404');

  const posted = await call(port, 'POST', '/api/comments', { as: m.viewerToken, body: { edit: f.edit, body: 'viewer note', at: 2 } });
  const id = String(posted.body.id);
  check(posted.status === 201, 'a viewer comments', posted.status);
  await pause(200);
  check(seen(ed, 'comments:changed').some((x) => x.id === id) && seen(out, 'comments:changed').length === 0, 'the editor is pushed it, the outsider not');
  const ownerRow = await call(port, 'POST', '/api/comments', { as: f.ownerToken, body: { edit: f.edit, body: 'owner note', at: 3 } });
  const ownerId = String(ownerRow.body.id);
  check((await call(port, 'PATCH', `/api/comments/${id}`, { as: m.viewerToken, body: { resolved: true } })).status === 403, 'a viewer cannot resolve');
  check(((await call(port, 'GET', q, { as: m.viewerToken })).body.comments as Row[]).every((c) => !c.canResolve), 'the viewer is offered no resolve');
  check((await call(port, 'DELETE', `/api/comments/${ownerId}`, { as: m.viewerToken })).status === 403, "a viewer cannot delete a teammate's comment");
  check((await call(port, 'PATCH', `/api/comments/${id}`, { as: m.editorToken, body: { resolved: true } })).status === 200, 'an editor resolves');
  check((await call(port, 'PATCH', `/api/comments/${ownerId}`, { as: f.outsiderToken, body: { resolved: true } })).status === 404, 'an outsider changes nothing (404)');

  const before = seen(guest, 'comments:changed').length;
  const secret = await call(port, 'POST', '/api/comments', { as: m.viewerToken, body: { edit: f.edit, body: 'team secret', at: 4, internal: true } });
  await pause(200);
  check(secret.status === 201 && ((await call(port, 'GET', q, { as: m.editorToken })).body.comments as Row[]).some((c) => c.body === 'team secret' && c.internal), 'an internal comment from a teammate reaches the team');
  check(seen(guest, 'comments:changed').length === before && !JSON.stringify((await call(port, 'GET', `/api/review/${link.token}`, { key: 't'.repeat(32) })).body).includes('team secret'), 'never the review-link guest');
  check((await call(port, 'DELETE', `/api/comments/${id}`, { as: m.viewerToken })).status === 200, 'a viewer deletes their own');

  const { Workspace } = await import('../../../models/Workspace');
  const { recheckEditRooms } = await import('../../editRoom');
  await Workspace.collection.updateOne({ _id: m.ws }, { $pull: { members: { userId: new mongoose.Types.ObjectId(m.viewer) } } } as never);
  await recheckEditRooms(m.viewer);
  await pause(200);
  check(seen(vw, 'comments:gone').length === 1, 'a removed member loses the watch');
  const n = seen(vw, 'comments:changed').length;
  await call(port, 'POST', '/api/comments', { as: f.ownerToken, body: { edit: f.edit, body: 'after removal', at: 5 } });
  await pause(200);
  check(seen(vw, 'comments:changed').length === n, 'and hears nothing more');
  check((await call(port, 'GET', q, { as: m.viewerToken })).status === 404, 'and REST answers 404');

  // A show guest (collab-access) who may comment: comments on the show they were added to, never on another show of the workspace.
  {
    const User = (await import('../../../models/User')).default;
    const { ShowGuest } = await import('../../../models/ShowGuest');
    const { Project, Recording, Edit } = await import('../../../models/Project');
    const { generateAccessToken } = await import('../../../utils/jwt');
    const gid = oid();
    await User.collection.insertOne({ _id: gid, name: 'Gus Guest', email: 'gus@example.test', tokenVersion: 0, provider: 'local' });
    await ShowGuest.create({ projectId: f.project, workspaceId: m.ws, email: 'gus@example.test', userId: gid, role: 'commenter', invitedBy: new mongoose.Types.ObjectId(f.owner) });
    const [p2, r2, e2] = [oid(), oid(), oid()];
    await Project.collection.insertOne({ _id: p2, userId: new mongoose.Types.ObjectId(f.owner), workspaceId: m.ws, name: 'Other show' });
    await Recording.collection.insertOne({ _id: r2, projectId: p2, name: 'Other take', duration: 60, status: 'ready' });
    const cut = await Edit.collection.findOne({ _id: new mongoose.Types.ObjectId(f.edit) });
    await Edit.collection.insertOne({ ...cut, _id: e2, projectId: p2, recordingId: r2 });
    const gTok = generateAccessToken(await User.findById(gid) as InstanceType<typeof User>);
    const onShow = await call(port, 'POST', '/api/comments', { as: gTok, body: { edit: f.edit, body: 'guest note', at: 6 } });
    check(onShow.status === 201, 'a show guest commenter comments on that show', onShow.status);
    check((await call(port, 'GET', q, { as: gTok })).status === 200, 'and reads its comments');
    const other = await call(port, 'POST', '/api/comments', { as: gTok, body: { edit: String(e2), body: 'should not land', at: 1 } });
    check(other.status === 404, 'but not on another show of the workspace (404)', other.status);
    check((await call(port, 'GET', `/api/comments?edit=${String(e2)}`, { as: gTok })).status === 404, 'nor reads its comments');
  }

  for (const l of [ed, vw, out, guest]) l.socket.close();
  await h.done();
  finish();
}

void main().catch((error: unknown) => { process.stdout.write(`review-team-db crashed: ${(error as Error).stack}\n`); process.exit(1); });
