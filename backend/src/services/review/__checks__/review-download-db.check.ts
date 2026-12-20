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
 *
 *   run (from backend/):  npx tsx src/services/review/__checks__/review-download-db.check.ts
 *   needs: CHECK_MONGO_URI, redis-server on the PATH.
 */
import { finish } from '../../publicApi/__checks__/harness';
import { call, check, makeLink, startReview } from './reviewHarness';

const KEY = 'd'.repeat(32);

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

  await h.done();
  finish();
}

void main().catch((error: unknown) => { process.stdout.write(`review-download-db crashed: ${(error as Error).stack}\n`); process.exit(1); });
