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
 *
 *   run (from backend/):  npx tsx src/services/review/__checks__/review-versions-db.check.ts
 *   needs: CHECK_MONGO_URI, redis-server on the PATH.
 */
import mongoose from 'mongoose';
import { finish } from '../../publicApi/__checks__/harness';
import { call, check, makeLink, startReview } from './reviewHarness';

const KEY = 'v'.repeat(32);
type V = { id: string; name: string; number: number; latest: boolean };
type Row = { id: string; body: string; parentId: string | null };
const bodies = (b: Record<string, unknown>) => ((b.comments ?? []) as Row[]).map((c) => c.body).sort();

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

  await h.done();
  finish();
}

void main().catch((error: unknown) => { process.stdout.write(`review-versions-db crashed: ${(error as Error).stack}\n`); process.exit(1); });
