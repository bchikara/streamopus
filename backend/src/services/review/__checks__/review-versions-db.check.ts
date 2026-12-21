/**
 * collab-link-version-stack: one review link, every version of an edit
 * (services/review/versionStack.ts, ShareLink.stack).
 * - stacking is opt-in: a link made without `stack: true` does not stack
 * - a stacked link shows the edit's newest finished export and
 *   lists the older ones, newest first, numbered
 * - `?v=` picks an older version (media, download and comments follow it);
 *   an unknown or foreign id falls back to the newest
 * - comments stay with their version; the editor's own comments show on the
 *   newest; replies follow their thread
 * - a new export becomes the newest at once
 * - a link made with stack off keeps its one export; `?v=` naming any other
 *   export (a newer one of the same edit, or unknown) is 404 on every route
 * - owner-attached versions ("Add to this link", POST /api/shares/:id/versions):
 *   on an unstacked link `?v=` may then name its own export or an attached one,
 *   anything else is still 404 on every route; the attached ones are listed,
 *   the newest plays. Only the link's owner attaches (security review
 *   2026-12-21: the answer is the full link view); a workspace editor, a
 *   viewer, a show guest, an outsider: 404 and nothing changes; a reviewer
 *   without an account: 401. Another edit's export:
 *   404; a stacked, take or turned-off link: 400
 * - Require approval: an unapproved version of a stacked link, or an
 *   unapproved attached one, is neither listed nor played nor downloaded
 *   through it; once approved it appears
 *
 *   run (from backend/):  npx tsx src/services/review/__checks__/review-versions-db.check.ts
 *   needs: CHECK_MONGO_URI, redis-server on the PATH.
 */
import mongoose from 'mongoose';
import { finish } from '../../publicApi/__checks__/harness';
import { call, check, makeLink, startReview, type Harness } from './reviewHarness';

const KEY = 'v'.repeat(32);
type V = { id: string; name: string; number: number; latest: boolean };
type Row = { id: string; body: string; parentId: string | null };
const bodies = (b: Record<string, unknown>) => ((b.comments ?? []) as Row[]).map((c) => c.body).sort();
const oid = () => new mongoose.Types.ObjectId();

/** A team on the show: an editor, a viewer, and a show guest with edit rights on this show only. */
async function team(h: Harness): Promise<{ editor: string; viewer: string; guest: string }> {
  const User = (await import('../../../models/User')).default;
  const { Workspace } = await import('../../../models/Workspace');
  const { Project } = await import('../../../models/Project');
  const { ShowGuest } = await import('../../../models/ShowGuest');
  const { generateAccessToken } = await import('../../../utils/jwt');
  const [editor, viewer, guest, ws] = [oid(), oid(), oid(), oid()];
  await User.collection.insertMany([
    { _id: editor, name: 'Maya Editor', email: 'maya@example.test', tokenVersion: 0, provider: 'local' },
    { _id: viewer, name: 'Vic Viewer', email: 'vic@example.test', tokenVersion: 0, provider: 'local' },
    { _id: guest, name: 'Gus Guest', email: 'gus@example.test', tokenVersion: 0, provider: 'local' },
  ]);
  const owner = new mongoose.Types.ObjectId(h.f.owner);
  await Workspace.collection.insertOne({ _id: ws, name: 'Team', ownerId: owner, members: [{ userId: owner, role: 'owner' }, { userId: editor, role: 'editor' }, { userId: viewer, role: 'viewer' }] });
  await Project.collection.updateOne({ _id: h.f.project }, { $set: { workspaceId: ws } });
  await ShowGuest.create({ projectId: h.f.project, workspaceId: ws, email: 'gus@example.test', userId: guest, role: 'editor', invitedBy: owner });
  const users = await User.find({ _id: { $in: [editor, viewer, guest] } });
  const tok = (id: mongoose.Types.ObjectId) => generateAccessToken(users.find((u) => String(u._id) === String(id)) as InstanceType<typeof User>);
  return { editor: tok(editor), viewer: tok(viewer), guest: tok(guest) };
}

/** Owner-attached versions on an unstacked link (`v1` its own, `v2` and `v3` later exports of the same edit). */
async function attached(h: Harness, third: string): Promise<void> {
  const { f, port } = h;
  const m = await team(h);
  const link = await makeLink(h, { kind: 'export', id: f.oldExport });
  check(link.share.stack === false && JSON.stringify(link.share.versionIds) === JSON.stringify([f.oldExport]), 'an unstacked link starts with only its own export', link.share.versionIds);
  const add = (as: string | undefined, exportId: string, id = link.id) => call(port, 'POST', `/api/shares/${id}/versions`, { ...(as ? { as } : {}), body: { exportId } });
  check((await add(undefined, f.newExport)).status === 401, 'a reviewer without an account cannot attach (401)');
  check((await add(f.outsiderToken, f.newExport)).status === 404, 'an outsider cannot attach (404)');
  check((await add(m.viewer, f.newExport)).status === 404, 'a workspace viewer cannot attach (404)');
  check((await add(m.guest, f.newExport)).status === 404, 'a show guest, even an editor one, cannot attach (404)');
  const base = `/api/review/${link.token}`;
  check((await call(port, 'GET', `${base}?v=${f.newExport}`, { key: KEY })).status === 404, 'refused attempts changed nothing: ?v=<v2> still 404');
  const { Export } = await import('../../../models/Project');
  const foreign = oid();
  const src = await Export.collection.findOne({ _id: new mongoose.Types.ObjectId(f.newExport) });
  await Export.collection.insertOne({ ...src, _id: foreign, editId: oid() });
  check((await add(f.ownerToken, String(foreign))).status === 404, "another edit's export is refused (404)");
  const stacked = await makeLink(h, { kind: 'export', id: f.oldExport, stack: true });
  check((await add(f.ownerToken, f.newExport, stacked.id)).status === 400, 'a stacked link needs no attaching (400)');
  const take = await makeLink(h, { kind: 'take', id: f.recording });
  check((await add(f.ownerToken, f.newExport, take.id)).status === 400, 'a take link cannot carry versions (400)');

  const added = await add(f.ownerToken, f.newExport);
  check(added.status === 200 && (added.body.share as { versionIds: string[] }).versionIds.includes(f.newExport), 'the owner attaches v2', added.status);
  const page = await call(port, 'GET', base, { key: KEY });
  const ids = (page.body.versions as V[]).map((v) => v.id);
  check(page.body.version === f.newExport && JSON.stringify(ids) === JSON.stringify([f.newExport, f.oldExport]), 'the attached one plays; v3 (not attached) is not listed', ids);
  check((await call(port, 'GET', `${base}?v=${f.oldExport}`, { key: KEY })).body.version === f.oldExport, '?v= of its own export opens');
  check((await call(port, 'GET', `${base}?v=${f.newExport}`, { key: KEY })).status === 200, '?v= of the attached export opens');
  const dl = await call(port, 'GET', `${base}/download?v=${f.newExport}`, { as: f.ownerToken });
  check(decodeURIComponent(String(dl.headers.location)).includes(`exports/${f.newExport}.mp4`), 'download follows the attached version');
  for (const p of ['', '/comments', '/media/video', '/download', '/here']) {
    const r = await call(port, p === '/here' ? 'POST' : 'GET', `${base}${p}?v=${third}`, { key: KEY, as: p === '/download' ? f.ownerToken : undefined });
    check(r.status === 404, `attached link: ?v=<not attached> on ${p || 'the page'} is 404`, r.status);
  }
  check((await call(port, 'POST', `${base}/comments?v=${third}`, { key: KEY, body: { name: 'Rita', body: 'sneaky', at: 1 } })).status === 404, 'attached link: a comment on a version not attached is 404');
  check((await call(port, 'GET', `${base}?v=${String(oid())}`, { key: KEY })).status === 404, 'attached link: an unknown ?v= is 404');

  const byEditor = await add(m.editor, third);
  check(byEditor.status === 404 && byEditor.body.share === undefined && !JSON.stringify(byEditor.body).includes(link.token), 'a workspace editor who is not the link owner: 404, no link view', byEditor.status);
  check((await call(port, 'GET', `${base}?v=${third}`, { key: KEY })).status === 404, 'and nothing changed: ?v=<v3> still 404');
  const after = await call(port, 'GET', `/api/shares?edit=${f.edit}`, { as: f.ownerToken });
  const row = ((after.body.shares ?? []) as Array<{ id: string; versionIds: string[] }>).find((x) => x.id === link.id);
  check(Boolean(row) && !row?.versionIds.includes(third), 'the link still lists only v1 and v2', row?.versionIds);
  await call(port, 'DELETE', `/api/shares/${link.id}`, { as: f.ownerToken });
  check((await add(f.ownerToken, f.newExport)).status === 400, 'a turned-off link takes no versions (400)');
}

async function approval(h: Harness, third: string): Promise<void> {
  const { f, port } = h;
  const { Workspace } = await import('../../../models/Workspace');
  const { Project } = await import('../../../models/Project');
  const { Approval } = await import('../../../models/Approval');
  const ws = oid();
  const owner = new mongoose.Types.ObjectId(f.owner);
  await Workspace.collection.insertOne({ _id: ws, name: 'Strict', ownerId: owner, members: [{ userId: owner, role: 'owner' }], settings: { requireApproval: true } });
  await Project.collection.updateOne({ _id: f.project }, { $set: { workspaceId: ws } });
  const approve = (id: string) => Approval.collection.insertOne({ kind: 'export', targetId: new mongoose.Types.ObjectId(id), ownerId: owner, projectId: f.project, status: 'approved', round: 1, approvers: [], links: [], history: [] });
  await approve(f.oldExport);
  const link = await makeLink(h, { kind: 'export', id: f.oldExport, stack: true });
  const base = `/api/review/${link.token}`;
  const page = await call(port, 'GET', base, { key: KEY });
  const ids = (page.body.versions as V[]).map((v) => v.id);
  check(page.body.version === f.oldExport && !ids.includes(third) && !ids.includes(f.newExport), 'stacked: unapproved versions are not listed or played', ids);
  check(!String((page.body.media as { video?: string }).video).includes(third), 'nor is their media served');
  const media = await call(port, 'GET', `${base}/media/video?v=${third}`, { key: KEY });
  check(!decodeURIComponent(String(media.headers.location)).includes(third), 'asking for it by ?v= plays the approved one');
  const plain = await makeLink(h, { kind: 'export', id: f.oldExport });
  check((await call(port, 'POST', `/api/shares/${plain.id}/versions`, { as: f.ownerToken, body: { exportId: f.newExport } })).status === 200, 'an unapproved export can be attached');
  const pb = `/api/review/${plain.token}`;
  const pp = await call(port, 'GET', pb, { key: KEY });
  check(pp.body.version === f.oldExport && !(pp.body.versions as V[]).some((v) => v.id === f.newExport), 'attached but unapproved: not listed or played', pp.body.versions);
  const pm = await call(port, 'GET', `${pb}/media/video?v=${f.newExport}`, { key: KEY });
  check(!decodeURIComponent(String(pm.headers.location)).includes(f.newExport), 'nor its media served');
  await approve(third);
  const later = await call(port, 'GET', base, { key: KEY });
  check(later.body.version === third, 'once approved it appears', later.body.version);
  await approve(f.newExport);
  check((await call(port, 'GET', pb, { key: KEY })).body.version === f.newExport, 'the attached one too, once approved');
}

async function main(): Promise<void> {
  const h = await startReview('review-versions');
  const { f, port } = h;
  const plain = await makeLink(h, { kind: 'export', id: f.oldExport });
  check(plain.share.stack === false, 'a new export link does not stack unless asked');
  const link = await makeLink(h, { kind: 'export', id: f.oldExport, stack: true });
  check(link.share.stack === true, 'a link made with stack: true stacks');
  const base = `/api/review/${link.token}`;
  const page = await call(port, 'GET', base, { key: KEY });
  const versions = page.body.versions as V[];
  check(page.body.version === f.newExport && versions.length === 2 && versions[0].id === f.newExport && versions[0].latest && versions[0].number === 2 && versions[1].number === 1, 'shows the newest, lists both', versions);
  check(String((page.body.media as { video?: string }).video).endsWith(`?v=${f.newExport}`), 'media follows the version');

  await call(port, 'POST', `${base}/comments?v=${f.oldExport}`, { key: KEY, body: { name: 'Rita', body: 'on v1', at: 2 } });
  const v1 = await call(port, 'GET', `${base}/comments?v=${f.oldExport}`, { key: KEY });
  const v1Root = ((v1.body.comments ?? []) as Row[]).find((c) => c.body === 'on v1');
  check(Boolean(v1Root), 'a comment on v1 shows on v1');
  await call(port, 'POST', `${base}/comments?v=${f.newExport}`, { key: KEY, body: { name: 'Rita', body: 'on v2', at: 3 } });
  await call(port, 'POST', '/api/comments', { as: f.ownerToken, body: { edit: f.edit, body: 'from the editor', at: 4 } });
  await call(port, 'POST', '/api/comments', { as: f.ownerToken, body: { edit: f.edit, body: 'reply on v1', parentId: v1Root?.id } });
  const latest = bodies((await call(port, 'GET', `${base}/comments`, { key: KEY })).body);
  const older = bodies((await call(port, 'GET', `${base}/comments?v=${f.oldExport}`, { key: KEY })).body);
  check(JSON.stringify(latest) === JSON.stringify(['from the editor', 'on v2']), 'newest: its own and the editor comments', latest);
  check(JSON.stringify(older) === JSON.stringify(['on v1', 'reply on v1']), 'v1: its own thread with its reply', older);

  const foreign = await call(port, 'GET', `${base}?v=${String(new mongoose.Types.ObjectId())}`, { key: KEY });
  check(foreign.body.version === f.newExport, 'an unknown version falls back to the newest');
  const dl = await call(port, 'GET', `${base}/download?v=${f.oldExport}`, { as: f.ownerToken });
  check(decodeURIComponent(String(dl.headers.location)).includes(`exports/${f.oldExport}.mp4`), 'download follows the version');

  const { Export } = await import('../../../models/Project');
  const third = new mongoose.Types.ObjectId();
  const old = await Export.collection.findOne({ _id: new mongoose.Types.ObjectId(f.newExport) });
  await Export.collection.insertOne({ ...old, _id: third, name: 'Cut v3', createdAt: new Date(Date.now() + 1000), files: [{ key: `exports/${String(third)}.mp4`, contentType: 'video/mp4', size: 1 }] });
  const now3 = await call(port, 'GET', base, { key: KEY });
  check(now3.body.version === String(third) && (now3.body.versions as V[]).length === 3, 'a new export becomes the newest at once');

  const single = await makeLink(h, { kind: 'export', id: f.oldExport, stack: false });
  const s = await call(port, 'GET', `/api/review/${single.token}`, { key: KEY });
  check(single.share.stack === false && (s.body.versions as V[]).length === 0 && s.body.version === null && s.body.title === 'Cut v1', 'stack off keeps its one export', s.body.title);
  const sb = `/api/review/${single.token}`;
  const own = await call(port, 'GET', `${sb}?v=${f.oldExport}`, { key: KEY });
  check(own.status === 200 && own.body.title === 'Cut v1', 'stack off: ?v= of its own export opens', own.status);
  const paths = ['', '/comments', '/media/video', '/download', '/here'];
  for (const p of paths) {
    const method = p === '/here' ? 'POST' : 'GET';
    const newer = await call(port, method, `${sb}${p}?v=${f.newExport}`, { key: KEY, as: p === '/download' ? f.ownerToken : undefined });
    check(newer.status === 404, `stack off: ?v=<newer> on ${p || 'the page'} is 404`, newer.status);
  }
  const posted = await call(port, 'POST', `${sb}/comments?v=${f.newExport}`, { key: KEY, body: { name: 'Rita', body: 'sneaky', at: 1 } });
  check(posted.status === 404, 'stack off: a comment on a newer version is 404', posted.status);
  const junk = await call(port, 'GET', `${sb}?v=${String(new mongoose.Types.ObjectId())}`, { key: KEY });
  check(junk.status === 404, 'stack off: an unknown ?v= is 404, not the link target', junk.status);
  const take = await makeLink(h, { kind: 'take', id: f.recording });
  check(take.share.stack === false, 'a take link never stacks');

  await attached(h, String(third));
  await approval(h, String(third));

  await h.done();
  finish();
}

void main().catch((error: unknown) => { process.stdout.write(`review-versions-db crashed: ${(error as Error).stack}\n`); process.exit(1); });
