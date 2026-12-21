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
  const body = rp.previewBody({ body: { rev: 4, access: 'everyone', expiresInDays: 9, kind: 'audio', resolution: '4k' } } as unknown as Request);
  check(body.kind === 'video' && body.resolution === '720p' && body.quality === 'small' && body.rev === 4, 'the preset wins over anything asked', body);
  check(JSON.stringify(body.forReview) === JSON.stringify({ access: 'comment', expiresInDays: null }), 'odd access and expiry fall back to comment and none', body.forReview);
  const me = await User.create({ name: 'Me Rp', email: 'me.rp@example.test', provider: 'local', emailVerified: true });
  const show = await Project.create({ userId: me._id, name: 'Preview show' });
  const take = await Recording.create({ projectId: show._id, name: 'Take', duration: 20, status: 'ready' });
  const base = { projectId: show._id, recordingId: take._id, userId: me._id, format: 'mp4', kind: 'video', status: 'ready', files: [{ key: 'uploads/exports/p.mp4', name: 'p.mp4', sizeBytes: 10, contentType: 'video/mp4' }] };
  try {
    const preview = await Export.create({ ...base, name: 'Cut (preview)', resolution: '720p', reviewShare: { access: 'comment', expiresInDays: 7 } });
    const plain = await Export.create({ ...base, name: 'Cut', resolution: '1080p' });
    const token = await rp.shareReviewPreview(preview._id);
    check(typeof token === 'string' && token.length > 20, 'a finished preview gets a review link');
    const link = await ShareLink.findOne({ exportId: preview._id }).lean<{ access: string; expiresAt?: Date }>();
    check(link?.access === 'comment' && Boolean(link.expiresAt), 'with the asked access and expiry', link);
    check(await rp.shareReviewPreview(preview._id) === null && await ShareLink.countDocuments({ exportId: preview._id }) === 1, 'only once');
    check(await Notification.countDocuments({ userId: me._id, dedupeKey: `review_preview:${preview._id}` }) === 1, 'whoever asked is told, with the link');
    check(await rp.shareReviewPreview(plain._id) === null && await ShareLink.countDocuments({ exportId: plain._id }) === 0, 'an ordinary export gets no link');
    check(await rp.shareReviewPreview(new mongoose.Types.ObjectId()) === null, 'an unknown export is nothing');
  } finally {
    await Promise.all([ShareLink.deleteMany({}), Notification.deleteMany({}), Export.deleteMany({}), Recording.deleteMany({}), Project.deleteMany({}), User.deleteMany({ email: /\.rp@example\.test$/ })]);
    await closeCheckDb();
  }
  process.stdout.write(`${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { process.stdout.write(`FAIL crashed ${(e as Error).stack}\n`); process.exit(1); });
