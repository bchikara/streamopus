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
  const { ReviewEmailSuppression } = await import('../../../models/ReviewEmailSuppression');
  await ReviewEmailSuppression.init();
  // The per-address and per-connection limits count in Redis (this check's own redis-server): start clean.
  const store = await import('../../../middleware/rateLimitStore');
  await store.rateLimitStoreReady();
  const Redis = (await import('ioredis')).default;
  const { redisOptions } = await import('../../../config/redis');
  const rc = new Redis(redisOptions({ lazyConnect: false }));
  const clearKeys = async (pattern: string) => { const ks = await rc.keys(pattern); if (ks.length) await rc.del(...ks); };
  await clearKeys('rl:review-email:*');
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
    // Email bombing (security review 2026-12-21): limits per ADDRESS across links and keys, per connection, and a lasting Stop.
    const fresh = () => crypto.randomBytes(24).toString('base64url');
    const token2 = crypto.randomBytes(32).toString('base64url');
    await ShareLink.create({ ownerId: owner._id, projectId: show._id, recordingId: take._id, kind: 'take', tokenHash: hashReviewToken(token2), sealed: seal(token2), access: 'comment' });
    const victim = 'victim.re@example.test';
    const pairs: Array<[string, string]> = [[token, fresh()], [token, fresh()], [token2, fresh()], [token2, fresh()]];
    const answers: Array<{ email: string; confirmed: boolean }> = [];
    for (const [t, k] of pairs) answers.push(await re.setReplyEmail(t, k, victim, undefined, '198.51.100.7'));
    check(mails(victim).length === 1, 'rotating reviewer keys and links: one confirmation per address per 10 minutes', mails(victim).length);
    check(answers.every((a) => a.confirmed === false && a.email === answers[0].email), 'a held-back address gets the same answer as a sent one');
    await re.setReplyEmail(token2, fresh(), 'Victim.RE+again@example.test', undefined, '198.51.100.7');
    check(mails('victim.re+again@example.test').length === 1, 'a +tag at a provider that does not document plus addressing is a different address');
    for (let i = 0; i < 5; i++) {
      await clearKeys('rl:review-email:to10m:*');
      await ReviewerEmail.updateMany({ toHash: { $exists: true }, confirmedAt: { $exists: false } }, { $set: { confirmExpiresAt: new Date(Date.now() - 1000) } });
      await re.setReplyEmail(i % 2 ? token : token2, fresh(), victim, undefined, '198.51.100.7');
    }
    check(mails(victim).length === 3, 'never more than 3 confirmations a day to one address', mails(victim).length);
    await clearKeys('rl:review-email:to10m:*');
    await re.setReplyEmail(token, fresh(), 'open.re@example.test', undefined, '203.0.113.9');
    await clearKeys('rl:review-email:to10m:*');
    await re.setReplyEmail(token, fresh(), 'open.re@example.test', undefined, '203.0.113.9');
    check(mails('open.re@example.test').length === 1, 'no second confirmation while one to that address on the same link is open');
    await clearKeys('rl:review-email:to10m:*');
    await re.setReplyEmail(token2, fresh(), 'open.re@example.test', undefined, '203.0.113.9');
    check(mails('open.re@example.test').length === 2, "a stranger's pending request on one link does not lock the address out of another link");
    let ipRefusal: number | null = null;
    for (let i = 1; i <= 11; i++) ipRefusal = await refusal(re.setReplyEmail(token, fresh(), `ip${i}.re@example.test`, undefined, '192.0.2.50'));
    check(ipRefusal === 429 && mails('ip10.re@example.test').length === 1 && mails('ip11.re@example.test').length === 0, 'at most 10 confirmations an hour per connection, whatever the reviewer key', ipRefusal);
    const quiet = 'quiet.re@example.test';
    await re.setReplyEmail(token, fresh(), quiet, undefined, '198.18.0.8');
    const stopText = mails(quiet)[0]?.text ?? '';
    const stopToken = /\/review-email\/stop\/([0-9a-f]{64}\.[A-Za-z0-9_-]+)/.exec(stopText)?.[1] ?? '';
    check(/Didn't ask for this\? Stop these emails/.test(stopText) && stopToken.length > 64, 'the confirmation carries a Stop these emails link');
    check(!(await re.stopConfirmations(`${stopToken.split('.')[0]}.forged`)), 'a forged stop link does nothing');
    check(await re.stopConfirmations(stopToken) && await ReviewEmailSuppression.countDocuments({}) === 1 && !(await ReviewerEmail.exists({ email: quiet })), 'Stop suppresses the address (hash only) and deletes its rows');
    check(!(await ReviewEmailSuppression.exists({ toHash: quiet })), 'the suppression keeps no plain address');
    await clearKeys('rl:review-email:*');
    const after = await re.setReplyEmail(token2, fresh(), quiet, undefined, '198.18.0.8');
    check(after.confirmed === false && mails(quiet).length === 1 && !(await ReviewerEmail.exists({ email: quiet })), 'a suppressed address gets nothing, with the same answer');
    check(!(await re.stopConfirmations(stopToken.replace(/^./, (c) => (c === 'a' ? 'b' : 'a')))), 'a stop link for another hash is refused');
    const tagged = 'quiet.re+work@example.test';
    await re.setReplyEmail(token2, fresh(), tagged, undefined, '198.18.0.8');
    check(mails(tagged).length === 1, "Stop covers the exact address only: a distinct +tag address (someone else's) still gets its confirmation");
    await clearKeys('rl:review-email:*');
    await re.setReplyEmail(token, fresh(), 'Quiet.RE@Example.test', undefined, '198.18.0.8');
    check(mails(quiet).length === 1 && !(await ReviewerEmail.exists({ email: quiet })), 'the stopped address in other letter case is still suppressed');
    // One canonical address everywhere (owner decision 2026-12-21): fold only where the provider documents aliasing.
    const guard = await import('../replyEmailGuard');
    check(guard.canonicalAddress(' J.Ane.Doe+news@GoogleMail.com ') === 'janedoe@gmail.com', 'Gmail: dots and +tag dropped, googlemail is gmail');
    check(guard.canonicalAddress('jane.doe+x@outlook.com') === 'jane.doe@outlook.com', 'Outlook: +tag dropped, dots kept');
    check(guard.canonicalAddress('Jane.Doe+x@example.test') === 'jane.doe+x@example.test', 'other providers: only lower case and trim');
    await clearKeys('rl:review-email:*');
    await re.setReplyEmail(token, fresh(), 'jane.doe@gmail.com', undefined, '100.64.0.1');
    const gStop = /\/review-email\/stop\/([0-9a-f]{64}\.[A-Za-z0-9_-]+)/.exec(mails('jane.doe@gmail.com')[0]?.text ?? '')?.[1] ?? '';
    check(await re.stopConfirmations(gStop), 'a Gmail address stops');
    await clearKeys('rl:review-email:*');
    await re.setReplyEmail(token2, fresh(), 'janedoe+news@googlemail.com', undefined, '100.64.0.1');
    await re.setReplyEmail(token, fresh(), 'J.A.N.E.D.O.E@gmail.com', undefined, '100.64.0.1');
    check(mails('janedoe+news@googlemail.com').length === 0 && mails('j.a.n.e.d.o.e@gmail.com').length === 0, 'Gmail dot and +tag spellings are suppressed together');
    await re.setReplyEmail(token, fresh(), 'jane.doe@example.test', undefined, '100.64.0.1');
    await clearKeys('rl:review-email:*');
    await re.setReplyEmail(token, fresh(), 'janedoe@example.test', undefined, '100.64.0.1');
    check(mails('jane.doe@example.test').length === 1 && mails('janedoe@example.test').length === 1, 'a dotted address at another provider is not folded: both get their own confirmation');
    await ReviewerEmail.deleteMany({ email: { $ne: 'rita.re@example.test' } });
    await clearKeys('rl:review-email:*');
    check(mails('rita.re@example.test').some((m) => /Sam replied to your comment/.test(m.subject)), 'the email names who replied');
    const row = await ReviewerEmail.findOne({ shareId: link._id }).lean<{ _id: unknown }>();
    await applyUnsubscribe({ t: 'reviewer', id: String(row?._id) });
    check(await ReviewerEmail.countDocuments({ shareId: link._id }) === 0, 'the one-click unsubscribe deletes the address');
    await re.setReplyEmail(token, keyA, 'rita2.re@example.test');
    await re.setReplyEmail(token, keyB, 'sam2.re@example.test');
    await re.confirmReplyEmail(confirmToken('rita2.re@example.test'));
    await re.confirmReplyEmail(confirmToken('sam2.re@example.test'));
    check(await re.sweepReviewerEmails() === 0, 'an open link keeps its addresses');
    await ShareLink.updateOne({ _id: link._id }, { $set: { revokedAt: new Date() } });
    check(await re.sweepReviewerEmails() === 2 && await ReviewerEmail.countDocuments({}) === 0, 'turning the link off deletes its addresses');
  } finally {
    await Promise.all([ReviewerEmail.deleteMany({}), Comment.deleteMany({}), ShareLink.deleteMany({}), Recording.deleteMany({}), Project.deleteMany({}), User.deleteMany({ email: /\.re@example\.test$/ })]);
    fs.rmSync(outbox, { recursive: true, force: true });
    await ReviewEmailSuppression.deleteMany({});
    await clearKeys('rl:review-email:*');
    rc.disconnect();
    await closeCheckDb();
  }
  process.stdout.write(`${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { process.stdout.write(`FAIL crashed ${(e as Error).stack}\n`); process.exit(1); });
