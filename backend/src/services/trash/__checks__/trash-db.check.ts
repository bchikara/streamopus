/**
 * The Trash against a real Mongo (utils/trashRules.ts, services/trash/), through the real HTTP handlers:
 *  - deleting a take moves it and its edits to the Trash: hidden from the Library, the editor and the
 *    show's lists, files kept; the Trash lists it with its edits;
 *  - roles: an outsider gets 404, a viewer 403 and no Trash; an editor restores; an editor cannot delete
 *    forever what someone else deleted, but can their own; an admin can delete anything forever;
 *  - restoring an edit whose take is in the Trash brings the take (and its other edits) back;
 *  - a podcast episode leaves the feed when trashed and returns when restored;
 *  - the purge pass (time hook `now`) leaves items younger than 30 days and deletes older ones with
 *    their rows and stored files;
 *  - account deletion purges trashed items at once, not after 30 days.
 *
 *   run:   npx tsx src/services/trash/__checks__/trash-db.check.ts
 *   needs: a local mongod on :27017 (a database of its own, utils/__checks__/checkDb) and Redis (queue
 *          cancels on purge). R2 is stubbed (no network): deletes are recorded.
 */
import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import type { Request, Response } from 'express';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';
import { Seeder, check, finish, id, stubR2, type R2Stub } from '../../__checks__/accountSeed';

type Id = mongoose.Types.ObjectId;
const DAY = 86_400_000;

function call(user: Id, params: Record<string, string> = {}, body: unknown = {}, query: Record<string, string> = {}) {
  const out: { status: number; body: Record<string, unknown> } = { status: 200, body: {} };
  const res = { status(c: number) { out.status = c; return res; }, json(b: Record<string, unknown>) { out.body = b; return res; }, setHeader() { return res; } };
  const req = { user: { userId: String(user) }, params, body, query, method: 'POST', headers: {} };
  return { req: req as unknown as Request, res: res as unknown as Response, out };
}

async function load() {
  const P = await import('../../../models/Project');
  return {
    User: (await import('../../../models/User')).default, Workspace: (await import('../../../models/Workspace')).Workspace,
    Project: P.Project, Recording: P.Recording, Edit: P.Edit, Export: P.Export, Track: (await import('../../../models/Track')).Track,
    Podcast: (await import('../../../models/Podcast')).Podcast, Episode: (await import('../../../models/Podcast')).PodcastEpisode,
    ContentExport: (await import('../../../models/ContentExport')).ContentExport, ShareLink: (await import('../../../models/ShareLink')).ShareLink,
    shares: await import('../../review/shares'), token: await import('../../../utils/reviewToken'),
    trash: await import('../../../controllers/trashController'), rec: await import('../../../controllers/recordingController'),
    edit: await import('../../../controllers/editController'), episode: await import('../../../controllers/podcastEpisodeController'),
    library: await import('../../../controllers/libraryController'), list: await import('../list'), purge: await import('../purge'),
    editSource: await import('../../editSource'), access: await import('../../workspaceAccess'), schedule: await import('../../podcast/schedule'),
  };
}
type M = Awaited<ReturnType<typeof load>>;

interface World { owner: Id; admin: Id; editor: Id; viewer: Id; outsider: Id; ws: Id; show: Id; take: Id; e1: Id; e2: Id; podcast: Id; ep: Id }

async function seedWorld(seed: Seeder, m: M): Promise<World> {
  const [owner, admin, editor, viewer, outsider, ws] = [id(), id(), id(), id(), id(), id()];
  for (const [u, n] of [[owner, 'Owner'], [admin, 'Admin'], [editor, 'Editor'], [viewer, 'Viewer'], [outsider, 'Outsider']] as Array<[Id, string]>) {
    await seed.put(m.User, { _id: u, name: n, email: `${n.toLowerCase()}-${String(u)}@cue.check`, provider: 'local', ...(u === outsider ? {} : { currentWorkspaceId: ws }) });
  }
  await seed.put(m.Workspace, { _id: ws, name: 'Team', ownerId: owner, members: [{ userId: owner, role: 'owner' }, { userId: admin, role: 'admin' }, { userId: editor, role: 'editor' }, { userId: viewer, role: 'viewer' }] });
  const show = await seed.put(m.Project, { userId: owner, workspaceId: ws, name: 'Show', recordings: [], edits: [], exports: [] });
  const take = await seed.put(m.Recording, { projectId: show, name: 'Take one', duration: 60, status: 'ready', tracks: [], participants: [], trackIds: [] });
  await seed.put(m.Track, { recordingId: take, type: 'video', sourceType: 'camera', sourceName: 'Cam', status: 'ready', s3Key: 'uploads/check/cam.mp4', size: 1000 });
  const e1 = await seed.put(m.Edit, { projectId: show, recordingId: take, userId: owner, name: 'Edit one', timeline: {}, rev: 1, duration: 10 });
  const e2 = await seed.put(m.Edit, { projectId: show, recordingId: take, userId: owner, name: 'Edit two', timeline: {}, rev: 1, duration: 10 });
  await seed.put(m.Export, { projectId: show, recordingId: take, editId: e2, userId: owner, name: 'Cut', format: 'mp4', status: 'ready', files: [{ key: 'uploads/exports/check/cut.mp4', name: 'cut.mp4', sizeBytes: 5, contentType: 'video/mp4' }] });
  await m.Project.updateOne({ _id: show }, { $set: { recordings: [take], edits: [e1, e2] } });
  const podcast = await seed.put(m.Podcast, { userId: owner, slug: `chk${String(id())}`, guid: String(id()), title: 'Pod', language: 'en', type: 'episodic' });
  const ep = await seed.put(m.Episode, { podcastId: podcast, userId: owner, guid: String(id()), title: 'Ep 1', notes: '', status: 'published', publishedAt: new Date(), source: { kind: 'take', id: take }, media: { state: 'ready', key: 'uploads/podcasts/check/ep1.mp3', sizeBytes: 9 }, chapters: [], downloads: 0 });
  return { owner, admin, editor, viewer, outsider, ws, show, take, e1, e2, podcast, ep };
}

interface Links { take: string; cut: string; e2Export: Id }
const LINKS = new Map<World, Links>();
const linksOf = (w: World): Links => LINKS.get(w)!;

/** A review link on the take and one on an export of its second edit. */
async function seedLinks(seed: Seeder, m: M, w: World): Promise<Links> {
  const t = m.token.newReviewToken(); const c = m.token.newReviewToken();
  await seed.put(m.ShareLink, { ownerId: w.owner, projectId: w.show, recordingId: w.take, kind: 'take', tokenHash: t.hash, sealed: 'x', access: 'comment', members: [], opens: 0 });
  const e2Export = (await m.Export.findOne({ editId: w.e2 }).select('_id').lean<{ _id: Id }>())!._id;
  await seed.put(m.ShareLink, { ownerId: w.owner, projectId: w.show, recordingId: w.take, kind: 'export', editId: w.e2, exportId: e2Export, tokenHash: c.hash, sealed: 'x', access: 'comment', members: [], opens: 0 });
  return { take: t.token, cut: c.token, e2Export };
}

/** Whether a review link opens and shows its target, as the public review page does. */
async function opens(m: M, token: string): Promise<boolean> {
  const found = await m.shares.shareByToken(token);
  return 'share' in found && (await m.shares.targetOfShare(found.share)) !== null;
}

async function deleteTakeStep(m: M, w: World): Promise<void> {
  const links = linksOf(w);
  check(await opens(m, links.take) && await opens(m, links.cut), 'review links open before the delete');
  const v = call(w.viewer, { id: String(w.take) }, {}); v.req.method = 'DELETE';
  await m.rec.deleteRecording(v.req, v.res);
  check(v.out.status === 403, 'a viewer cannot delete a take', v.out);
  const c = call(w.editor, { id: String(w.take) });
  await m.rec.deleteRecording(c.req, c.res);
  check(c.out.status === 200 && c.out.body.trashed === true, 'an editor moves the take to the Trash', c.out);
  const take = await m.Recording.findById(w.take).lean<{ deletedAt?: Date; deletedBy?: Id }>();
  check(Boolean(take?.deletedAt) && String(take?.deletedBy) === String(w.editor), 'the take row is kept with deletedAt and who deleted it');
  check(await m.Edit.countDocuments({ recordingId: w.take, trashedWith: w.take, deletedAt: { $type: 'date' } }) === 2, 'its two edits went to the Trash with it');
  check(await m.Track.countDocuments({ recordingId: w.take }) === 1, 'its tracks and files are kept');
  const show = await m.Project.findById(w.show).lean<{ recordings: Id[]; edits: Id[] }>();
  check((show?.recordings ?? []).length === 0 && (show?.edits ?? []).length === 0, 'the show no longer lists the take or its edits');
  const lib = call(w.owner, {}, {}, {});
  await m.library.listLibrary(lib.req, lib.res);
  check(!JSON.stringify(lib.out.body).includes(String(w.take)), 'the Library does not list it');
  check(await m.editSource.ownedRecording(String(w.take), String(w.owner)) === null, 'the editor cannot open it');
  check(await m.access.editFor(String(w.e1), String(w.owner), 'view') === null, 'its edits cannot be opened');
  const mine = await m.list.listTrash(String(w.owner));
  const row = mine.items.find((i) => i.id === String(w.take));
  check(mine.allowed && row?.kind === 'take' && row.withEdits === 2 && row.daysLeft === 30 && row.sizeBytes === 1000 && row.deletedBy === 'Editor', 'the Trash lists the take with its edits, 30 days and size', row);
  check(!mine.items.some((i) => i.id === String(w.e1)), 'edits that went with the take are not listed on their own');
  check(!(await m.list.listTrash(String(w.viewer))).allowed, 'a viewer has no Trash');
  check(!(await m.list.listTrash(String(w.outsider))).items.some((i) => i.id === String(w.take)), 'an outsider does not see it');
  const found = await m.shares.shareByToken(links.take);
  check('status' in found && found.status === 410, 'the take\'s review link answers 410 while it is in the Trash', found);
  check(!(await opens(m, links.cut)), 'so does the link to an export of its edit');
  await m.ShareLink.updateMany({}, { $unset: { suspendedAt: '' } });
  const { takeTarget, exportTarget } = await import('../../review/targets');
  check(await takeTarget(String(w.take)) === null && await exportTarget(String(links.e2Export)) === null, 'even unsuspended, the resolvers show nothing in the Trash');
  await m.ShareLink.updateMany({ recordingId: w.take }, { $set: { suspendedAt: new Date() } });
}

async function restoreStep(m: M, w: World): Promise<void> {
  const o = call(w.outsider, { kind: 'take', id: String(w.take) });
  await m.trash.restoreItem(o.req, o.res);
  check(o.out.status === 404, 'an outsider restoring gets 404 (ids cannot be probed)', o.out);
  const v = call(w.viewer, { kind: 'take', id: String(w.take) });
  await m.trash.restoreItem(v.req, v.res);
  check(v.out.status === 403, 'a viewer restoring gets 403', v.out);
  const e = call(w.editor, { kind: 'take', id: String(w.take) });
  await m.trash.restoreItem(e.req, e.res);
  check(e.out.status === 200, 'an editor restores the take', e.out);
  check(await m.Recording.countDocuments({ _id: w.take, deletedAt: null }) === 1, 'the take is back');
  check(await m.Edit.countDocuments({ recordingId: w.take, deletedAt: null, trashedWith: { $exists: false } }) === 2, 'its edits came back with it');
  const show = await m.Project.findById(w.show).lean<{ recordings: Id[]; edits: Id[] }>();
  check(show?.recordings.length === 1 && show.edits.length === 2, 'the show lists them again');
  check(await opens(m, linksOf(w).take) && await opens(m, linksOf(w).cut), 'restored, its review links work again');
  const again = call(w.editor, { kind: 'take', id: String(w.take) });
  await m.trash.restoreItem(again.req, again.res);
  check(again.out.status === 404, 'restoring twice says it is no longer in the Trash');
}

async function editStep(m: M, w: World): Promise<void> {
  const d = call(w.editor, { id: String(w.e1) });
  await m.edit.deleteEdit(d.req, d.res);
  check(d.out.status === 200 && Boolean((await m.Edit.findById(w.e1).lean<{ deletedAt?: Date }>())?.deletedAt), 'deleting an edit moves it to the Trash');
  const t = call(w.admin, { id: String(w.take) });
  await m.rec.deleteRecording(t.req, t.res);
  check(await m.Edit.countDocuments({ _id: w.e2, trashedWith: w.take }) === 1, 'the take takes its other edit along');
  const r = call(w.editor, { kind: 'edit', id: String(w.e1) });
  await m.trash.restoreItem(r.req, r.res);
  check(r.out.status === 200 && await m.Recording.countDocuments({ _id: w.take, deletedAt: null }) === 1, 'restoring the edit brings its take back first', r.out);
  check(await m.Edit.countDocuments({ recordingId: w.take, deletedAt: null }) === 2, 'and the edit that went with the take');
}

async function purgeRightsStep(m: M, w: World, r2: R2Stub): Promise<void> {
  const byAdmin = call(w.admin, { id: String(w.e2) });
  await m.edit.deleteEdit(byAdmin.req, byAdmin.res);
  const e = call(w.editor, { kind: 'edit', id: String(w.e2) });
  await m.trash.purgeItem(e.req, e.res);
  check(e.out.status === 403, 'an editor cannot delete forever what an admin deleted', e.out);
  await m.Edit.updateOne({ _id: w.e2 }, { $set: { deletedBy: w.editor } });
  const own = call(w.editor, { kind: 'edit', id: String(w.e2) });
  await m.trash.purgeItem(own.req, own.res);
  check(own.out.status === 200 && !(await m.Edit.exists({ _id: w.e2 })), 'the editor deletes forever what they deleted', own.out);
  check(await m.ShareLink.countDocuments({ editId: w.e2 }) === 0, 'delete forever deletes its review links');
  check(await m.Export.countDocuments({ editId: w.e2 }) === 0 && r2.deleted.has('uploads/exports/check/cut.mp4'), 'its exports and their files went too', [...r2.deleted]);
}

async function episodeStep(m: M, w: World, now: number): Promise<void> {
  const live = async () => m.Episode.countDocuments({ podcastId: w.podcast, ...m.schedule.liveFilter(new Date()) });
  check(await live() === 1, 'the episode is in the feed');
  const d = call(w.owner, { id: String(w.podcast), episodeId: String(w.ep) });
  await m.episode.removeEpisode(d.req, d.res);
  check(d.out.status === 200 && await live() === 0, 'a trashed episode leaves the feed', d.out);
  const r = call(w.owner, { kind: 'episode', id: String(w.ep) });
  await m.trash.restoreItem(r.req, r.res);
  check(r.out.status === 200 && await live() === 1, 'restored, it is back in the feed', r.out);
  const o = call(w.admin, { kind: 'episode', id: String(w.ep) });
  await m.episode.removeEpisode(d.req, d.res);
  await m.trash.restoreItem(o.req, o.res);
  check(o.out.status === 404, 'only the podcast owner can restore an episode');
  await m.Episode.updateOne({ _id: w.ep }, { $set: { deletedAt: new Date(now) } });
}

async function expiryStep(m: M, w: World, r2: R2Stub, now: number): Promise<void> {
  const t = call(w.admin, { id: String(w.take) });
  await m.rec.deleteRecording(t.req, t.res);
  await m.Recording.updateOne({ _id: w.take }, { $set: { deletedAt: new Date(now) } });
  await m.Edit.updateMany({ recordingId: w.take }, { $set: { deletedAt: new Date(now) } });
  const early = await m.purge.purgeExpired(now + 29 * DAY);
  check(early.takes === 0 && early.episodes === 0 && await m.Recording.exists({ _id: w.take }) !== null, 'nothing is purged before 30 days', early);
  const due = await m.purge.purgeExpired(now + 31 * DAY);
  check(due.takes === 1 && due.episodes === 1, 'after 30 days the take and the episode are deleted forever', due);
  check(!(await m.Recording.exists({ _id: w.take })) && await m.Track.countDocuments({ recordingId: w.take }) === 0 && await m.Edit.countDocuments({ recordingId: w.take }) === 0, 'with their tracks and edits');
  check(await m.ShareLink.countDocuments({ recordingId: w.take }) === 0, 'and their review links');
  check(r2.deleted.has('uploads/check/cam.mp4') && r2.deleted.has('uploads/podcasts/check/ep1.mp3'), 'and their stored files', [...r2.deleted]);
}

async function accountStep(seed: Seeder, m: M, r2: R2Stub): Promise<void> {
  const u = await seed.put(m.User, { name: 'Leaver', email: `leaver-${String(id())}@cue.check`, provider: 'local' });
  const show = await seed.put(m.Project, { userId: u, name: 'Mine', recordings: [], edits: [], exports: [] });
  const take = await seed.put(m.Recording, { projectId: show, name: 'Gone', duration: 1, status: 'ready', tracks: [], participants: [], trackIds: [], deletedAt: new Date(), deletedBy: u });
  await seed.put(m.Track, { recordingId: take, type: 'audio', sourceType: 'mic', sourceName: 'Mic', status: 'ready', s3Key: 'uploads/check/leaver.m4a', size: 3 });
  const pod = await seed.put(m.Podcast, { userId: u, slug: `chk${String(id())}`, guid: String(id()), title: 'P', language: 'en', type: 'episodic' });
  await seed.put(m.Episode, { podcastId: pod, userId: u, guid: String(id()), title: 'E', notes: '', status: 'draft', source: { kind: 'take', id: take }, media: { state: 'ready', key: 'uploads/podcasts/check/leaver.mp3' }, chapters: [], downloads: 0, deletedAt: new Date() });
  await seed.put(m.ContentExport, { userId: u, scope: 'mine', status: 'ready', parts: [{ n: 1, key: 'uploads/content-exports/check/part-1.zip', sizeBytes: 1, files: 1 }], links: [] });
  const { deleteAccountWithContents } = await import('../../accountDeletion');
  await deleteAccountWithContents(String(u));
  check(!(await m.Recording.exists({ _id: take })) && !(await m.Episode.exists({ podcastId: pod })) && !(await m.ContentExport.exists({ userId: u })), 'account deletion purges trashed items and archives at once');
  check(r2.deleted.has('uploads/check/leaver.m4a') && r2.deleted.has('uploads/podcasts/check/leaver.mp3') && r2.deleted.has('uploads/content-exports/check/part-1.zip'), 'with their stored files', [...r2.deleted]);
}

async function main(): Promise<void> {
  await openCheckDb('trash-db');
  const r2 = stubR2();
  const seed = new Seeder();
  const m = await load();
  const now = Date.now();
  try {
    const w = await seedWorld(seed, m);
    LINKS.set(w, await seedLinks(seed, m, w));
    await deleteTakeStep(m, w);
    await restoreStep(m, w);
    await editStep(m, w);
    await purgeRightsStep(m, w, r2);
    await episodeStep(m, w, now);
    await expiryStep(m, w, r2, now);
    await accountStep(seed, m, r2);
  } finally {
    await seed.cleanUp();
    await closeCheckDb();
  }
  finish();
}

main().catch((e: unknown) => {
  process.stdout.write(`FAIL crashed ${e instanceof Error ? e.stack ?? e.message : String(e)}\n`);
  process.exit(1);
});
