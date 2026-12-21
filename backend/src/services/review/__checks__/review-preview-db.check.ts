/**
 * "Send for review" before the final export (services/review/reviewPreview.ts)
 * against a real local Mongo: the request is the preview preset (720p, small,
 * the link's access and expiry checked), and a finished preview gets exactly
 * one review link and one inbox line for whoever asked; an ordinary export
 * gets none.
 *
 *   run:   npx tsx src/services/review/__checks__/review-preview-db.check.ts
 *   needs: CHECK_MONGO_URI (its own database).
 */
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import type { Request } from 'express';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

async function main(): Promise<void> {
  await openCheckDb('review-preview');
  const User = (await import('../../../models/User')).default;
  const { Project, Recording, Export } = await import('../../../models/Project');
  const { ShareLink } = await import('../../../models/ShareLink');
  const { Notification } = await import('../../../models/Notification');
  await Promise.all([ShareLink.init(), Notification.init()]);
  const rp = await import('../reviewPreview');
  const ask = (b: unknown) => rp.previewRequest({ body: b } as unknown as Request);
  const good = ask({ rev: 4, access: 'view', expiresInDays: 7, kind: 'audio', resolution: '4k', forReview: { access: 'comment' } });
  check(good.ok && good.body.kind === 'video' && good.body.resolution === '720p' && good.body.quality === 'small' && good.body.rev === 4, 'the preset wins over anything asked', good);
  check(good.ok && !('forReview' in good.body) && good.share.access === 'view' && good.share.expiresInDays === 7, 'the link choices travel beside the body, never in it', good);
  check(!ask({ access: 'everyone' }).ok && !ask({ expiresInDays: 9 }).ok && !ask({ expiresInDays: '7' }).ok, 'odd access or expiry is refused, never coerced (security review 2026-12-21)');
  const none = ask({});
  check(none.ok && none.share.access === 'comment' && none.share.expiresInDays === null, 'nothing asked = comment link, no end');
  // createExport takes the link's choices only from res.locals (set by createReviewPreview), never from a client's body.
  const ctl = fs.readFileSync(path.resolve(__dirname, '../../../controllers/editExportController.ts'), 'utf8');
  check(!/req\.body\??\.forReview/.test(ctl) && /res\.locals\.reviewShare/.test(ctl), 'an ordinary export request can never attach a review link');
  const me = await User.create({ name: 'Me Rp', email: 'me.rp@example.test', provider: 'local', emailVerified: true });
  const show = await Project.create({ userId: me._id, name: 'Preview show' });
  const take = await Recording.create({ projectId: show._id, name: 'Take', duration: 20, status: 'ready' });
  const base = { projectId: show._id, recordingId: take._id, userId: me._id, format: 'mp4', kind: 'video', status: 'ready', files: [{ key: 'uploads/exports/p.mp4', name: 'p.mp4', sizeBytes: 10, contentType: 'video/mp4' }] };
  try {
    const preview = await Export.create({ ...base, name: 'Cut (preview)', resolution: '720p', reviewShare: { access: 'comment', expiresInDays: 7 } });
    const plain = await Export.create({ ...base, name: 'Cut', resolution: '1080p' });
    const token = await rp.shareReviewPreview(preview._id);
    check(typeof token === 'string' && token.length > 20, 'a finished preview gets a review link');
    const link = await ShareLink.findOne({ exportId: preview._id }).lean<{ access: string; expiresAt?: Date; stack?: boolean }>();
    check(link?.access === 'comment' && Boolean(link.expiresAt), 'with the asked access and expiry', link);
    check(link?.stack !== true, 'a review-preview link never stacks', link?.stack);
    check(await rp.shareReviewPreview(preview._id) === null && await ShareLink.countDocuments({ exportId: preview._id }) === 1, 'only once');
    check(await Notification.countDocuments({ userId: me._id, dedupeKey: `review_preview:${preview._id}` }) === 1, 'whoever asked is told, with the link');
    check(await rp.shareReviewPreview(plain._id) === null && await ShareLink.countDocuments({ exportId: plain._id }) === 0, 'an ordinary export gets no link');
    check(await rp.shareReviewPreview(new mongoose.Types.ObjectId()) === null, 'an unknown export is nothing');
    // Who may send work out: members of the show's workspace (as POST /api/shares), never a guest on the show.
    const { Workspace } = await import('../../../models/Workspace');
    const { ShowGuest } = await import('../../../models/ShowGuest');
    const gus = await User.create({ name: 'Gus Rp', email: 'gus.rp@example.test', provider: 'local', emailVerified: true });
    const ws = await Workspace.create({ name: 'Rp team', ownerId: me._id, members: [{ userId: me._id, role: 'owner', joinedAt: new Date() }] });
    const team = await Project.create({ userId: me._id, workspaceId: ws._id, name: 'Team show' });
    await ShowGuest.create({ projectId: team._id, workspaceId: ws._id, email: 'gus.rp@example.test', userId: gus._id, role: 'editor', invitedBy: me._id });
    check(await rp.mayShareFromShow(String(me._id), team._id), 'a member may send the show out for review');
    check(!(await rp.mayShareFromShow(String(gus._id), team._id)), 'an editor guest on the show may not');
    const teamTake = await Recording.create({ projectId: team._id, name: 'Team take', duration: 20, status: 'ready' });
    const guestPreview = await Export.create({ ...base, projectId: team._id, recordingId: teamTake._id, userId: gus._id, name: 'Guest preview', resolution: '720p', reviewShare: { access: 'comment', expiresInDays: null } });
    check(await rp.shareReviewPreview(guestPreview._id) === null && await ShareLink.countDocuments({ exportId: guestPreview._id }) === 0, 'a preview whose maker is only a guest gets no link (checked again when ready)');
    await Promise.all([ShowGuest.deleteMany({}), Workspace.deleteMany({}), User.deleteMany({ _id: gus._id })]);
  } finally {
    await Promise.all([ShareLink.deleteMany({}), Notification.deleteMany({}), Export.deleteMany({}), Recording.deleteMany({}), Project.deleteMany({}), User.deleteMany({ email: /\.rp@example\.test$/ })]);
    await closeCheckDb();
  }
  process.stdout.write(`${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { process.stdout.write(`FAIL crashed ${(e as Error).stack}\n`); process.exit(1); });
