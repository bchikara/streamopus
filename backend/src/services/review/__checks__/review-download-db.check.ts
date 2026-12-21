/**
 * collab-link-download-toggle: a per-link "allow download" switch
 * (models/ShareLink.ts allowDownload, controllers/reviewController.ts getReviewDownload).
 * - a new link is off; the page says canDownload false and the download is
 *   403 `download-off` with no signed link at all
 * - an older link without the field stays off
 * - the owner turns it on (at making or later): canDownload true and a
 *   302 to a short signed link that downloads as an attachment
 * - turning it off again refuses at once; the owner signed in may always
 * - a take link downloads its picture file the same way
 * - a bad value is refused
 * - media (security review 2026-12-20): always inline with no file name; with
 *   downloads off a 4-minute link, with them on an hour; under Require
 *   approval an unapproved export is not played (403), once approved it is
 *
 *   run (from backend/):  npx tsx src/services/review/__checks__/review-download-db.check.ts
 *   needs: CHECK_MONGO_URI, redis-server on the PATH.
 */
import { finish } from '../../publicApi/__checks__/harness';
import mongoose from 'mongoose';
import { call, check, makeLink, startReview, type Harness } from './reviewHarness';

const KEY = 'd'.repeat(32);

async function media(h: Harness): Promise<void> {
  const { f, port } = h;
  const off = await makeLink(h, { kind: 'export', id: f.newExport });
  const on = await makeLink(h, { kind: 'export', id: f.newExport, allowDownload: true });
  const locOf = async (token: string, as?: string) => {
    const r = await call(port, 'GET', `/api/review/${token}/media/video`, as ? { as } : { key: KEY });
    return { status: r.status, loc: decodeURIComponent(String(r.headers.location ?? '')), code: r.body.code };
  };
  const a = await locOf(off.token);
  check(a.status === 302 && /X-Amz-Expires=240\b/.test(a.loc) && /response-content-disposition=inline(&|$)/.test(a.loc) && !/filename/.test(a.loc), 'downloads off: 4-minute inline link, no file name', a.loc.slice(0, 300));
  const b = await locOf(on.token);
  check(b.status === 302 && /X-Amz-Expires=3600\b/.test(b.loc) && /response-content-disposition=inline/.test(b.loc), 'downloads on: an hour, still inline');
  const { Workspace } = await import('../../../models/Workspace');
  const { Project } = await import('../../../models/Project');
  const { Approval } = await import('../../../models/Approval');
  const ws = new mongoose.Types.ObjectId();
  const owner = new mongoose.Types.ObjectId(f.owner);
  await Workspace.collection.insertOne({ _id: ws, name: 'Strict', ownerId: owner, members: [{ userId: owner, role: 'owner' }], settings: { requireApproval: true } });
  await Project.collection.updateOne({ _id: f.project }, { $set: { workspaceId: ws } });
  const c = await locOf(off.token);
  check(c.status === 403 && c.code === 'approval-required' && !c.loc, 'Require approval: an unapproved export is not played', c);
  check((await locOf(off.token, f.ownerToken)).status === 302, 'its owner still plays it');
  await Approval.collection.insertOne({ kind: 'export', targetId: new mongoose.Types.ObjectId(f.newExport), ownerId: owner, projectId: f.project, status: 'approved', round: 1, approvers: [], links: [], history: [] });
  check((await locOf(off.token)).status === 302, 'once approved it plays');
}

async function main(): Promise<void> {
  const h = await startReview('review-download');
  const { f, port } = h;
  const { ShareLink } = await import('../../../models/ShareLink');
  const off = await makeLink(h, { kind: 'export', id: f.newExport });
  check(off.share.allowDownload === false, 'a new link is off');
  const page = await call(port, 'GET', `/api/review/${off.token}`, { key: KEY });
  check(page.body.canDownload === false, 'the page offers no download');
  const refused = await call(port, 'GET', `/api/review/${off.token}/download`, { key: KEY });
  check(refused.status === 403 && refused.body.code === 'download-off' && !refused.headers.location, 'download refused, no signed link', refused.status);

  await ShareLink.updateOne({ _id: off.id }, { $unset: { allowDownload: 1 } });
  check((await call(port, 'GET', `/api/review/${off.token}/download`, { key: KEY })).status === 403, 'an older link without the field stays off');

  const bad = await call(port, 'PATCH', `/api/shares/${off.id}`, { as: f.ownerToken, body: { allowDownload: 'yes' } });
  check(bad.status === 400, 'a bad value is refused', bad.status);
  const on = await call(port, 'PATCH', `/api/shares/${off.id}`, { as: f.ownerToken, body: { allowDownload: true } });
  check((on.body.share as { allowDownload?: boolean }).allowDownload === true, 'owner turns it on');
  check((await call(port, 'GET', `/api/review/${off.token}`, { key: KEY })).body.canDownload === true, 'the page offers a download');
  const got = await call(port, 'GET', `/api/review/${off.token}/download`, { key: KEY });
  const loc = decodeURIComponent(String(got.headers.location ?? ''));
  check(got.status === 302 && loc.includes(`exports/${f.newExport}.mp4`) && /attachment; filename="Cut v2\.mp4"/.test(loc) && /X-Amz-Expires=300/.test(loc), 'a short signed attachment link', loc.slice(0, 200));

  await call(port, 'PATCH', `/api/shares/${off.id}`, { as: f.ownerToken, body: { allowDownload: false } });
  check((await call(port, 'GET', `/api/review/${off.token}/download`, { key: KEY })).status === 403, 'off again refuses at once');
  check((await call(port, 'GET', `/api/review/${off.token}/download`, { as: f.ownerToken })).status === 302, 'the owner may always');

  const take = await makeLink(h, { kind: 'take', id: f.recording, allowDownload: true });
  const t = await call(port, 'GET', `/api/review/${take.token}/download`, { key: KEY });
  check(t.status === 302 && decodeURIComponent(String(t.headers.location)).includes('tracks/cam.webm'), 'a take link downloads its picture', t.status);

  await media(h);
  await h.done();
  finish();
}

void main().catch((error: unknown) => { process.stdout.write(`review-download-db crashed: ${(error as Error).stack}\n`); process.exit(1); });
