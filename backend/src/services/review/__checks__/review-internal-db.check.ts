/**
 * collab-internal-comments: team-only comments never reach a review link
 * (models/Comment.ts internal, services/review/comments.ts loadComments/findInStream,
 * commentNotify.ts, commentPush.ts).
 * - the owner writes an internal thread; their list marks it `internal`
 * - a guest's page and re-read never carry it (not even its words), a signed-in
 *   link member's neither; the guest's socket hears no nudge for it
 * - a guest cannot reply to it, change, resolve or delete it (404)
 * - a reply to an internal thread is internal; a guest asking for `internal`
 *   writes an ordinary comment
 * - a link member @mentioned in an internal comment is not notified
 *   (an ordinary mention is)
 *
 *   run (from backend/):  npx tsx src/services/review/__checks__/review-internal-db.check.ts
 *   needs: CHECK_MONGO_URI, redis-server on the PATH.
 */
import { finish } from '../../publicApi/__checks__/harness';
import { call, check, listen, makeLink, pause, seen, startReview, watch } from './reviewHarness';

const KEY = 'i'.repeat(32);
type Row = { id: string; body: string; internal: boolean; parentId: string | null };

async function main(): Promise<void> {
  const h = await startReview('review-internal');
  const { f, port } = h;
  const { Notification } = await import('../../../models/Notification');
  const link = await makeLink(h, { kind: 'export', id: f.newExport, access: 'comment' });
  await call(port, 'GET', `/api/review/${link.token}`, { as: f.outsiderToken });
  const guest = await listen(port, { review: link.token });
  const owner = await listen(port, { token: f.ownerToken });
  await watch(owner, { edit: f.edit });

  const made = await call(port, 'POST', '/api/comments', { as: f.ownerToken, body: { edit: f.edit, body: 'Team only: the sponsor hates this @Otto Outside', at: 2, internal: true } });
  const id = String(made.body.id);
  check((made.body.comments as Row[]).find((c) => c.id === id)?.internal === true, 'owner sees it marked internal');
  await pause(200);
  check(seen(owner, 'comments:changed').length === 1 && seen(guest, 'comments:changed').length === 0, 'only the team hears the nudge');

  const page = await call(port, 'GET', `/api/review/${link.token}`, { key: KEY });
  const again = await call(port, 'GET', `/api/review/${link.token}/comments`, { key: KEY });
  const member = await call(port, 'GET', `/api/review/${link.token}`, { as: f.outsiderToken });
  check(![page, again, member].some((r) => JSON.stringify(r.body).includes('sponsor hates')), 'never in a guest or member answer');
  check((await call(port, 'GET', `/api/review/${link.token}`, { as: f.ownerToken })).body.comments !== undefined, 'owner on the review page still reads');

  const reply = await call(port, 'POST', `/api/review/${link.token}/comments`, { key: KEY, body: { name: 'Rita', body: 'sneaky', parentId: id } });
  check(reply.status === 404, 'guest cannot reply to it', reply.status);
  for (const [m, body] of [['PATCH', { resolved: true }], ['PATCH', { body: 'x' }], ['DELETE', undefined]] as const) {
    const r = await call(port, m, `/api/review/${link.token}/comments/${id}`, { key: KEY, body });
    check(r.status === 404, `guest ${m} ${body ? Object.keys(body)[0] : ''} is 404`, r.status);
  }
  const ownerReply = await call(port, 'POST', '/api/comments', { as: f.ownerToken, body: { edit: f.edit, body: 'agreed, cut it', parentId: id } });
  check((ownerReply.body.comments as Row[]).find((c) => c.parentId === id)?.internal === true, 'a reply in an internal thread is internal');
  check(!JSON.stringify((await call(port, 'GET', `/api/review/${link.token}/comments`, { key: KEY })).body).includes('agreed, cut'), 'its reply is hidden from guests');

  const sly = await call(port, 'POST', `/api/review/${link.token}/comments`, { key: KEY, body: { name: 'Rita', body: 'I asked for internal', at: 3, internal: true } });
  check(sly.status === 201 && (sly.body.comments as Row[]).some((c) => c.body === 'I asked for internal' && !c.internal), 'a guest cannot write internal');

  await pause(300);
  const mentioned = await Notification.countDocuments({ userId: f.outsider, kind: 'comment_mention' });
  check(mentioned === 0, 'a link member mentioned in an internal comment is not notified', mentioned);
  await call(port, 'POST', '/api/comments', { as: f.ownerToken, body: { edit: f.edit, body: 'Open note for @Otto Outside', at: 4 } });
  await pause(300);
  check(await Notification.countDocuments({ userId: f.outsider, kind: 'comment_mention' }) === 1, 'an ordinary mention is');

  guest.socket.close(); owner.socket.close();
  await h.done();
  finish();
}

void main().catch((error: unknown) => { process.stdout.write(`review-internal-db crashed: ${(error as Error).stack}\n`); process.exit(1); });
