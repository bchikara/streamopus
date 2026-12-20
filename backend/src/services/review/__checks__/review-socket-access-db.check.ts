/**
 * Review-page sockets lose access as soon as the link does (security review
 * 2026-12-20; socket/reviewSocket.ts, services/review/commentPush.ts
 * closeLinkSockets/closeLinksWhere). For each way access ends, a connected
 * guest page is closed and hears no further nudge:
 * - revoked behind the socket's back (no direct close): the re-check closes it
 * - the end date passes while connected
 * - the owner changes the end date (reconnects with the new one)
 * - the owner sets a password (reconnect refused without the pass, accepted with it)
 * - the take or edit goes to the Trash (suspendLinks)
 * - staff take the take down (trust/takedown.ts)
 * - the owner's account is suspended (trust/suspension.ts)
 *
 *   run (from backend/):  npx tsx src/services/review/__checks__/review-socket-access-db.check.ts
 *   needs: CHECK_MONGO_URI, redis-server on the PATH.
 */
import mongoose from 'mongoose';
import { finish } from '../../publicApi/__checks__/harness';
import { call, check, listen, makeLink, pause, seen, startReview, type Harness, type Listener } from './reviewHarness';

const KEY = 'g'.repeat(32);

async function nudgedAfterClose(h: Harness, l: Listener, token: string, label: string): Promise<void> {
  const before = seen(l, 'comments:changed').length;
  await call(h.port, 'POST', '/api/comments', { as: h.f.ownerToken, body: { edit: h.f.edit, body: `after ${label}`, at: 1 } });
  await call(h.port, 'POST', '/api/comments', { as: h.f.ownerToken, body: { take: h.f.recording, body: `after ${label}`, at: 1 } });
  await pause(200);
  check(!l.socket.connected && seen(l, 'comments:changed').length === before, `${label}: guest closed and hears nothing more`, { connected: l.socket.connected, token: token.slice(0, 4) });
}

async function revokedQuietly(h: Harness): Promise<void> {
  const { ShareLink } = await import('../../../models/ShareLink');
  const link = await makeLink(h, { kind: 'export', id: h.f.newExport });
  const g = await listen(h.port, { review: link.token });
  check(g.error === null, 'race: guest connects');
  await ShareLink.updateOne({ _id: link.id }, { $set: { revokedAt: new Date() } });
  await pause(700);
  check(seen(g, 'review:closed').length === 1, 'race: re-check closes a link revoked without a push');
  await nudgedAfterClose(h, g, link.token, 'quiet revoke');
}

async function expiry(h: Harness): Promise<void> {
  const { ShareLink } = await import('../../../models/ShareLink');
  const link = await makeLink(h, { kind: 'export', id: h.f.newExport, expiresInDays: 7 });
  await ShareLink.updateOne({ _id: link.id }, { $set: { expiresAt: new Date(Date.now() + 1200) } });
  const g = await listen(h.port, { review: link.token });
  check(g.error === null, 'expiry: guest connects before the end');
  await pause(1600);
  check(seen(g, 'review:closed').length >= 1, 'expiry: closed when the end date passes');
  await nudgedAfterClose(h, g, link.token, 'expiry');

  const other = await makeLink(h, { kind: 'export', id: h.f.newExport, expiresInDays: 7 });
  const g2 = await listen(h.port, { review: other.token });
  await call(h.port, 'PATCH', `/api/shares/${other.id}`, { as: h.f.ownerToken, body: { expiresInDays: 1 } });
  await pause(250);
  check(seen(g2, 'review:closed')[0]?.reason === 'changed' && !g2.socket.connected, 'expiry change: page closed to reconnect');
  check((await listen(h.port, { review: other.token })).error === null, 'expiry change: reconnect works');
}

async function password(h: Harness): Promise<void> {
  const link = await makeLink(h, { kind: 'export', id: h.f.newExport });
  const g = await listen(h.port, { review: link.token });
  await call(h.port, 'PATCH', `/api/shares/${link.id}`, { as: h.f.ownerToken, body: { password: 'open sesame' } });
  await pause(250);
  check(seen(g, 'review:closed')[0]?.reason === 'password', 'password set: page closed with reason password');
  await nudgedAfterClose(h, g, link.token, 'password');
  check((await listen(h.port, { review: link.token })).error === 'Password needed', 'password set: reconnect without the pass refused');
  const unlock = await call(h.port, 'POST', `/api/review/${link.token}/unlock`, { body: { password: 'open sesame' }, key: KEY });
  const cookie = String(unlock.headers['set-cookie']?.[0] ?? '').split(';')[0];
  check((await listen(h.port, { review: link.token }, cookie)).error === null, 'password set: reconnect with the pass works');
}

async function trashTakedownSuspend(h: Harness): Promise<void> {
  const { suspendLinks, resumeEditLinks, resumeTakeLinks } = await import('../../trash/links');
  const { takeDown, restore } = await import('../../trust/takedown');
  const { suspendAccount } = await import('../../trust/suspension');
  const editId = new mongoose.Types.ObjectId(h.f.edit);
  const recId = new mongoose.Types.ObjectId(h.f.recording);

  const x = await makeLink(h, { kind: 'export', id: h.f.newExport });
  const g1 = await listen(h.port, { review: x.token });
  await suspendLinks({ editId });
  await pause(250);
  check(seen(g1, 'review:closed').length === 1, 'trash: page closed');
  await nudgedAfterClose(h, g1, x.token, 'trash');
  await resumeEditLinks(editId);

  const t = await makeLink(h, { kind: 'take', id: h.f.recording });
  const g2 = await listen(h.port, { review: t.token });
  check(g2.error === null, 'takedown: guest connects');
  const done = await takeDown({ kind: 'review', id: recId, label: 'Take one' }, { by: String(new mongoose.Types.ObjectId()), reason: 'check' });
  await pause(250);
  check(done.ok && seen(g2, 'review:closed').length === 1, 'takedown: page closed', done);
  await nudgedAfterClose(h, g2, t.token, 'takedown');
  await restore({ kind: 'review', id: recId, label: 'Take one' });
  await resumeTakeLinks(recId);

  const s = await makeLink(h, { kind: 'export', id: h.f.newExport });
  const g3 = await listen(h.port, { review: s.token });
  check(g3.error === null, 'suspend: guest connects');
  await suspendAccount(h.f.owner, 'other', null);
  await pause(250);
  check(seen(g3, 'review:closed').length === 1 && !g3.socket.connected, 'owner suspended: page closed');
  check((await listen(h.port, { review: s.token })).error !== null, 'owner suspended: cannot reconnect');
}

async function main(): Promise<void> {
  const h = await startReview('review-socket-access');
  (await import('../../../socket/reviewSocket')).setReviewRecheckMsForChecks(300);
  await revokedQuietly(h);
  await expiry(h);
  await password(h);
  await trashTakedownSuspend(h);
  await h.done();
  finish();
}

void main().catch((error: unknown) => { process.stdout.write(`review-socket-access-db crashed: ${(error as Error).stack}\n`); process.exit(1); });
