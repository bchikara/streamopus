/**
 * collab-share-activity: per-link activity for the owner
 * (models/ShareActivity.ts, services/review/shareActivity.ts).
 * - a guest's open, play, comment and download, and a signed-in member's open,
 *   each make one line with the name and time; reloading within 30 minutes
 *   does not add lines; the owner's own visits are not recorded
 * - the review page's download (fetch with ?json=1 and X-Reviewer-Key) answers
 *   {url} and credits the reviewer by name; with downloads off it is 403 and
 *   records nothing; the key never has to be in the URL
 * - a link decision (approved / changes requested) is a line
 * - only the owner reads it (someone else: 404); the view carries no visitor
 *   hash, and nothing stored holds an address
 * - lines go with the link's export (purgeLinksOfExports) and with the owner
 *
 *   run (from backend/):  npx tsx src/services/review/__checks__/review-activity-db.check.ts
 *   needs: CHECK_MONGO_URI, redis-server on the PATH.
 */
import mongoose from 'mongoose';
import { finish } from '../../publicApi/__checks__/harness';
import { call, check, makeLink, pause, startReview } from './reviewHarness';

const KEY = 'a'.repeat(32);
type Line = { kind: string; name: string; signedIn: boolean; at: string };

async function main(): Promise<void> {
  const h = await startReview('review-activity');
  const { f, port } = h;
  const { ShareActivity } = await import('../../../models/ShareActivity');
  const link = await makeLink(h, { kind: 'export', id: f.newExport, allowDownload: true });
  const base = `/api/review/${link.token}`;
  const named = { 'X-Reviewer-Name': 'Rita Reviewer' };
  await call(port, 'GET', base, { key: KEY, headers: named });
  await call(port, 'GET', base, { key: KEY, headers: named });
  await call(port, 'POST', `${base}/viewed`, { key: KEY, body: { name: 'Rita Reviewer' } });
  await call(port, 'POST', `${base}/comments`, { key: KEY, body: { name: 'Rita Reviewer', body: 'Nice', at: 1 } });
  await call(port, 'GET', `${base}/download?name=Rita%20Reviewer`, { key: KEY });
  await call(port, 'GET', base, { as: f.outsiderToken });
  await call(port, 'GET', base, { as: f.ownerToken });
  await call(port, 'POST', `${base}/viewed`, { as: f.ownerToken });
  const KEY2 = 'b'.repeat(32);
  const asPage = await call(port, 'GET', `${base}/download?json=1`, { key: KEY2, headers: { 'X-Reviewer-Name': encodeURIComponent('Bo Browser') } });
  check(asPage.status === 200 && typeof asPage.body.url === 'string' && /attachment/.test(decodeURIComponent(String(asPage.body.url))) && !asPage.headers.location, 'the page download answers a signed attachment link', asPage.status);
  const offLink = await makeLink(h, { kind: 'export', id: f.newExport });
  const offTry = await call(port, 'GET', `/api/review/${offLink.token}/download?json=1`, { key: KEY2, headers: { 'X-Reviewer-Name': 'Bo' } });
  check(offTry.status === 403 && !offTry.body.url, 'with downloads off the page download is refused, no link');
  const { recordShareActivity } = await import('../shareActivity');
  const shareRow = { _id: new mongoose.Types.ObjectId(link.id), ownerId: new mongoose.Types.ObjectId(f.owner) };
  await recordShareActivity(shareRow, { kind: 'reviewer', reviewerId: 'x'.repeat(40), link: { access: 'comment' } }, 'approved', 'Ada Approver');
  await pause(300);

  const r = await call(port, 'GET', `/api/shares/${link.id}/activity`, { as: f.ownerToken });
  const lines = (r.body.activity ?? []) as Line[];
  const offLines = (await call(port, 'GET', `/api/shares/${offLink.id}/activity`, { as: f.ownerToken })).body.activity as Line[];
  check(!offLines.some((l) => l.kind === 'downloaded'), 'a refused download is not recorded');
  const kinds = lines.map((l) => `${l.kind}:${l.name}`).sort();
  check(JSON.stringify(kinds) === JSON.stringify(['approved:Ada Approver', 'commented:Rita Reviewer', 'downloaded:Bo Browser', 'downloaded:Rita Reviewer', 'opened:Otto Outside', 'opened:Rita Reviewer', 'viewed:Rita Reviewer']), 'one line per visitor and kind, owner not recorded', kinds);
  check(lines.find((l) => l.name === 'Otto Outside')?.signedIn === true && lines.find((l) => l.kind === 'commented')?.signedIn === false, 'signed-in and guest told apart');
  check(lines.every((l) => !('who' in l) && typeof l.at === 'string'), 'the view has times and no visitor hash');
  check((await call(port, 'GET', `/api/shares/${link.id}/activity`, { as: f.outsiderToken })).status === 404, "someone else's link activity is 404");
  const stored = JSON.stringify(await ShareActivity.find({ shareId: link.id }).lean());
  check(!/127\.0\.0\.1|::ffff|"ip"/.test(stored), 'no address stored');

  const { purgeLinksOfExports } = await import('../reviewCleanup');
  await purgeLinksOfExports([new mongoose.Types.ObjectId(f.newExport)]);
  check(await ShareActivity.countDocuments({ shareId: link.id }) === 0, 'lines go with the export');

  await h.done();
  finish();
}

void main().catch((error: unknown) => { process.stdout.write(`review-activity-db crashed: ${(error as Error).stack}\n`); process.exit(1); });
