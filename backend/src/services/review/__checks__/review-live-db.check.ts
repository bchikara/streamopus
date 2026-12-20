/**
 * collab-comment-live-push: comments reach open pages live
 * (services/review/commentPush.ts, socket/reviewSocket.ts,
 * socket/handlers/commentWatchHandlers.ts).
 *
 * Real routes and a real Socket.IO server on a throwaway database:
 * - the owner's page watches its edit (same owner check as REST; an outsider
 *   and a bad id are refused) and a review page joins by the link token
 *   (an unknown token is refused)
 * - a reviewer's comment, a reply, a resolve, an edit and a delete each nudge
 *   both pages; the nudge never carries text
 * - a review page of another stream hears nothing
 * - GET /api/review/:token/comments reads without counting an opening
 * - revoking the link closes its open review pages (`review:closed`)
 *
 *   run (from backend/):  npx tsx src/services/review/__checks__/review-live-db.check.ts
 *   needs: CHECK_MONGO_URI, redis-server on the PATH.
 */
import { finish } from '../../publicApi/__checks__/harness';
import { call, check, listen, makeLink, pause, seen, startReview, watch } from './reviewHarness';

async function main(): Promise<void> {
  const h = await startReview('review-live');
  const { f, port } = h;
  const link = await makeLink(h, { kind: 'export', id: f.newExport, access: 'comment' });
  check(Boolean(link.token), 'owner made an export link', link.share);
  const takeLink = await makeLink(h, { kind: 'take', id: f.recording, access: 'comment' });

  const owner = await listen(port, { token: f.ownerToken });
  check((await watch(owner, { edit: f.edit })).ok === true, 'owner watches their edit');
  const outsider = await listen(port, { token: f.outsiderToken });
  check((await watch(outsider, { edit: f.edit })).ok === false, 'outsider cannot watch the edit');
  check((await watch(outsider, { edit: 'nope' })).ok !== true, 'bad id refused');
  const guest = await listen(port, { review: link.token });
  check(guest.error === null, 'review page connects with its token', guest.error);
  const other = await listen(port, { review: takeLink.token });
  const bad = await listen(port, { review: 'x'.repeat(43) });
  check(bad.error !== null, 'unknown token refused');

  const posted = await call(port, 'POST', `/api/review/${link.token}/comments`, { key: 'k'.repeat(32), body: { name: 'Rita', body: 'Secret plan words', at: 3 } });
  check(posted.status === 201, 'reviewer comments', posted.body);
  const id = String(posted.body.id);
  await pause(200);
  const o1 = seen(owner, 'comments:changed'), g1 = seen(guest, 'comments:changed');
  check(o1.length === 1 && o1[0].kind === 'new' && o1[0].id === id && o1[0].stream === `edit:${f.edit}`, 'owner nudged with the stream', o1);
  check(g1.length === 1 && g1[0].kind === 'new' && !('stream' in g1[0]), 'review page nudged, no stream name', g1);
  check(!JSON.stringify([...owner.got, ...guest.got]).includes('Secret plan'), 'no comment text over the socket');
  check(seen(outsider, 'comments:changed').length === 0 && seen(other, 'comments:changed').length === 0, 'outsider and other stream hear nothing');

  await call(port, 'POST', '/api/comments', { as: f.ownerToken, body: { edit: f.edit, parentId: id, body: 'On it' } });
  await call(port, 'PATCH', `/api/comments/${id}`, { as: f.ownerToken, body: { resolved: true } });
  await call(port, 'PATCH', `/api/review/${link.token}/comments/${id}`, { key: 'k'.repeat(32), body: { body: 'Changed words' } });
  await pause(250);
  const kinds = seen(guest, 'comments:changed').map((x) => x.kind);
  check(JSON.stringify(kinds) === JSON.stringify(['new', 'reply', 'resolved', 'edited']), 'reply, resolve, edit nudged in order', kinds);
  await call(port, 'DELETE', `/api/comments/${id}`, { as: f.ownerToken });
  await pause(200);
  check(seen(owner, 'comments:changed').slice(-1)[0]?.kind === 'deleted', 'delete nudged');

  const opensBefore = Number(((await call(port, 'GET', `/api/shares?edit=${f.edit}`, { as: f.ownerToken })).body.shares as Array<{ id: string; opens: number }>).find((s) => s.id === link.id)?.opens);
  const read = await call(port, 'GET', `/api/review/${link.token}/comments`, { key: 'k'.repeat(32) });
  check(read.status === 200 && Array.isArray(read.body.comments), 'comments read again', read.status);
  const opensAfter = Number(((await call(port, 'GET', `/api/shares?edit=${f.edit}`, { as: f.ownerToken })).body.shares as Array<{ id: string; opens: number }>).find((s) => s.id === link.id)?.opens);
  check(opensBefore === opensAfter, 'a re-read is not an opening', { opensBefore, opensAfter });

  await call(port, 'DELETE', `/api/shares/${link.id}`, { as: f.ownerToken });
  await pause(250);
  check(seen(guest, 'review:closed').length === 1 && !guest.socket.connected, 'revoke closes the review page');
  check((await listen(port, { review: link.token })).error !== null, 'revoked link cannot reconnect');

  for (const l of [owner, outsider, other]) l.socket.close();
  await h.done();
  finish();
}

void main().catch((error: unknown) => { process.stdout.write(`review-live-db crashed: ${(error as Error).stack}\n`); process.exit(1); });
