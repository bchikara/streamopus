/**
 * Review-link reviewers' opt-in reply email against a real local Mongo
 * (services/review/replyEmail.ts): needs the reviewer's browser key and a
 * link that allows comments, stores one address per reviewer and link, emails
 * a reviewer when someone else replies in their thread (never for their own
 * reply), the one-click unsubscribe deletes the address, and turning the link
 * off deletes every address of it.
 *
 *   run:   npx tsx src/services/review/__checks__/reply-email-db.check.ts
 *   needs: CHECK_MONGO_URI (its own database). Mail goes to a throwaway outbox.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const outbox = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-reply-outbox-'));
process.env.EMAIL_MODE = 'outbox';
process.env.EMAIL_OUTBOX_DIR = outbox;

import dotenv from 'dotenv';
dotenv.config();
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}
async function refusal(p: Promise<unknown>): Promise<number | null> {
  try { await p; return null; } catch (e) { return (e as { status?: number }).status ?? 500; }
}
const mails = (to: string) => fs.readdirSync(outbox).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(outbox, f), 'utf8')) as { to: string; subject: string; text?: string; html?: string }).filter((m) => m.to === to);
const confirmToken = (to: string): string => (mails(to).map((m) => /\/review-email\/confirm\/([A-Za-z0-9_-]+)/.exec(m.text ?? '')?.[1]).filter(Boolean).pop() ?? '');

async function main(): Promise<void> {
  await openCheckDb('reply-email');
  const User = (await import('../../../models/User')).default;
  const { Project, Recording } = await import('../../../models/Project');
  const { ShareLink } = await import('../../../models/ShareLink');
  const { Comment } = await import('../../../models/Comment');
  const { ReviewerEmail } = await import('../../../models/ReviewerEmail');
  await ReviewerEmail.init();
  const { hashReviewToken, reviewerIdOf } = await import('../../../utils/reviewToken');
  const { seal } = await import('../../../utils/secretBox');
  const re = await import('../replyEmail');
  const { applyUnsubscribe } = await import('../../email/unsubscribe');
  const owner = await User.create({ name: 'Own Re', email: 'own.re@example.test', provider: 'local', emailVerified: true });
  const show = await Project.create({ userId: owner._id, name: 'Reply show' });
  const take = await Recording.create({ projectId: show._id, name: 'Take', duration: 30, status: 'ready' });
  const token = crypto.randomBytes(32).toString('base64url');
  const viewToken = crypto.randomBytes(32).toString('base64url');
  const link = await ShareLink.create({ ownerId: owner._id, projectId: show._id, recordingId: take._id, kind: 'take', tokenHash: hashReviewToken(token), sealed: seal(token), access: 'comment' });
  await ShareLink.create({ ownerId: owner._id, projectId: show._id, recordingId: take._id, kind: 'take', tokenHash: hashReviewToken(viewToken), sealed: seal(viewToken), access: 'view' });
  const keyA = crypto.randomBytes(24).toString('base64url');
  const keyB = crypto.randomBytes(24).toString('base64url');
  const rid = (k: string) => reviewerIdOf(k, String(link._id)) as string;
  const comment = (key: string, name: string, body: string, parentId?: unknown) => Comment.create({ ownerId: owner._id, projectId: show._id, recordingId: take._id, stream: 'take', at: 1, body, author: { reviewerId: rid(key), shareId: link._id, name }, ...(parentId ? { parentId } : {}) });
  try {
    check((await refusal(re.setReplyEmail(token, 'short', 'rita.re@example.test'))) === 400, 'a browser key is needed');
    check((await refusal(re.setReplyEmail(token, keyA, 'not-an-address'))) === 400, 'an address is checked');
    check((await refusal(re.setReplyEmail(viewToken, keyA, 'rita.re@example.test'))) === 403, 'a watch-only link takes no address');
    const set = await re.setReplyEmail(token, keyA, 'Rita.RE@example.test');
    check(set.email.startsWith('r') && set.email.includes('*') && !set.email.includes('ita.re@'), 'the address is shown masked', set);
    check((await re.getReplyEmail(token, keyB)).email === null, "another reviewer does not see it");
    // Double opt-in (security review 2026-12-21): pending until the address confirms; the confirmation carries nothing about the work.
    const conf = mails('rita.re@example.test');
    check(conf.length === 1 && /Confirm/.test(conf[0].subject) && !(conf[0].text ?? '').includes(token) && !(conf[0].html ?? '').includes(token) && !/Reply show/.test(conf[0].text ?? ''), 'a confirmation goes out without the review link or the work', conf.map((m) => m.subject));
    check((await re.getReplyEmail(token, keyA)).confirmed === false, 'pending until confirmed');
    check((await refusal(re.setReplyEmail(token, keyA, 'other.re@example.test'))) === 429, 'one confirmation email per 10 minutes per reviewer and link');
    const root = await comment(keyA, 'Rita', 'The intro is long');
    const early = await comment(keyB, 'Sam', 'Early reply', root._id);
    check(await re.emailReviewers({ title: 'Reply show' }, early) === 0, 'no reply email to an unconfirmed address');
    const secret = confirmToken('rita.re@example.test');
    check(!(await re.confirmReplyEmail('x'.repeat(43))), 'a wrong token confirms nothing');
    check(await re.confirmReplyEmail(secret), 'the address confirms with its link');
    check(!(await re.confirmReplyEmail(secret)), 'the link works once');
    check((await re.getReplyEmail(token, keyA)).confirmed === true, 'confirmed');
    const mine = await comment(keyA, 'Rita', 'Also the outro', root._id);
    check(await re.emailReviewers({ title: 'Reply show' }, mine) === 0, 'never for your own reply');
    const reply = await comment(keyB, 'Sam', 'Agreed, trimming it', root._id);
    check(await re.emailReviewers({ title: 'Reply show' }, reply) === 1, 'a reply by someone else emails the confirmed reviewer');
    // A password link takes an address only with its password pass.
    const { hashPassword } = await import('../../passwordHash');
    const passToken = crypto.randomBytes(32).toString('base64url');
    await ShareLink.create({ ownerId: owner._id, projectId: show._id, recordingId: take._id, kind: 'take', tokenHash: hashReviewToken(passToken), sealed: seal(passToken), access: 'comment', passHash: await hashPassword('opensesame'), passVer: 1 });
    check((await refusal(re.setReplyEmail(passToken, keyA, 'rita.re@example.test'))) === 401, 'a password link needs its pass first');
    // An address never confirmed is deleted once its link has ended.
    await re.setReplyEmail(token, crypto.randomBytes(24).toString('base64url'), 'nobody.re@example.test');
    await ReviewerEmail.updateOne({ email: 'nobody.re@example.test' }, { $set: { confirmExpiresAt: new Date(Date.now() - 1000) } });
    check(await re.sweepReviewerEmails() === 1 && !(await ReviewerEmail.exists({ email: 'nobody.re@example.test' })), 'an unconfirmed address is deleted after a day');
    check(mails('rita.re@example.test').some((m) => /Sam replied to your comment/.test(m.subject)), 'the email names who replied');
    const row = await ReviewerEmail.findOne({ shareId: link._id }).lean<{ _id: unknown }>();
    await applyUnsubscribe({ t: 'reviewer', id: String(row?._id) });
    check(await ReviewerEmail.countDocuments({ shareId: link._id }) === 0, 'the one-click unsubscribe deletes the address');
    await re.setReplyEmail(token, keyA, 'rita.re@example.test');
    await re.setReplyEmail(token, keyB, 'sam.re@example.test');
    await re.confirmReplyEmail(confirmToken('rita.re@example.test'));
    await re.confirmReplyEmail(confirmToken('sam.re@example.test'));
    check(await re.sweepReviewerEmails() === 0, 'an open link keeps its addresses');
    await ShareLink.updateOne({ _id: link._id }, { $set: { revokedAt: new Date() } });
    check(await re.sweepReviewerEmails() === 2 && await ReviewerEmail.countDocuments({}) === 0, 'turning the link off deletes its addresses');
  } finally {
    await Promise.all([ReviewerEmail.deleteMany({}), Comment.deleteMany({}), ShareLink.deleteMany({}), Recording.deleteMany({}), Project.deleteMany({}), User.deleteMany({ email: /\.re@example\.test$/ })]);
    fs.rmSync(outbox, { recursive: true, force: true });
    await closeCheckDb();
  }
  process.stdout.write(`${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { process.stdout.write(`FAIL crashed ${(e as Error).stack}\n`); process.exit(1); });
