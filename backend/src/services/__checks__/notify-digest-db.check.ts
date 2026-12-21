/**
 * Batched collaboration email against a real local Mongo (utils/notifyBatch.ts,
 * services/notify.ts, services/notifyDigest.ts): an @mention emails at once,
 * comments and approvals wait for the person's batch (15 min by default),
 * one email per batch with only the lines not read in the app, never twice,
 * nothing when all were read; "each at once" and "off" settings; nobody is
 * told about their own action; the one-click unsubscribe turns batches off.
 *
 *   run:   npx tsx src/services/__checks__/notify-digest-db.check.ts
 *   needs: CHECK_MONGO_URI (its own database). Mail goes to a throwaway outbox.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const outbox = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-digest-outbox-'));
process.env.EMAIL_MODE = 'outbox';
process.env.EMAIL_OUTBOX_DIR = outbox;

import dotenv from 'dotenv';
dotenv.config();
import { closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

interface Mail { to: string; subject: string; text?: string }
const mails = (to: string): Mail[] => fs.readdirSync(outbox).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(outbox, f), 'utf8')) as Mail).filter((m) => m.to === to);
const MIN = 60_000;

async function main(): Promise<void> {
  await openCheckDb('notify-digest');
  const User = (await import('../../models/User')).default;
  const { Notification } = await import('../../models/Notification');
  await Notification.init();
  const { notify } = await import('../notify');
  const { sendDigests, setBatchSetting } = await import('../notifyDigest');
  const { applyUnsubscribe } = await import('../email/unsubscribe');
  const mk = (name: string, email: string) => User.create({ name, email, provider: 'local', emailVerified: true });
  const [ana, ben, cal] = await Promise.all([mk('Ana Dg', 'ana.dg@example.test'), mk('Ben Dg', 'ben.dg@example.test'), mk('Cal Dg', 'cal.dg@example.test')]);
  const A = String(ana._id);
  try {
    await notify(A, 'comment_mention', { title: 'Sam mentioned you on Intro', body: 'look', link: '/dashboard', dedupeKey: 'm1' });
    check(mails('ana.dg@example.test').length === 1, 'an @mention emails at once');
    await notify(A, 'comment_reply', { title: 'Sam replied on Intro', link: '/dashboard', dedupeKey: 'r1' });
    await notify(A, 'approval_request', { title: 'Sam asked you to approve Intro', link: '/dashboard', dedupeKey: 'a1' });
    await notify(A, 'comment_new', { title: 'Sam commented on Intro', link: '/dashboard', dedupeKey: 'c1' });
    check(mails('ana.dg@example.test').length === 1, 'comments and approvals wait for the batch');
    check(await Notification.countDocuments({ userId: ana._id, emailPending: true }) === 2, 'two lines wait (comment_new is not emailed unless turned on)');
    await Notification.updateOne({ userId: ana._id, dedupeKey: 'r1' }, { $set: { read: true } });
    check(await sendDigests() === 0, 'not due before the window');
    check(await sendDigests(Date.now() + 16 * MIN) === 1, 'due after 15 minutes: one email');
    const got = mails('ana.dg@example.test');
    check(got.length === 2 && /approve Intro/.test(got[1].subject) && !/replied/.test(got[1].text ?? ''), 'it holds only the unread line', got.map((m) => m.subject));
    check(await sendDigests(Date.now() + 16 * MIN) === 0, 'never twice');

    await notify(A, 'comment_reply', { title: 'Read already', dedupeKey: 'r2' });
    await Notification.updateOne({ userId: ana._id, dedupeKey: 'r2' }, { $set: { read: true } });
    check(await sendDigests(Date.now() + 16 * MIN) === 0, 'nothing when every line was read in the app');

    await setBatchSetting(String(ben._id), 'immediate');
    await notify(String(ben._id), 'comment_reply', { title: 'Sam replied to Ben', dedupeKey: 'b1' });
    check(mails('ben.dg@example.test').length === 1, '"each at once" emails at once');
    await setBatchSetting(String(cal._id), 'hourly');
    await notify(String(cal._id), 'approval_decision', { title: 'Sam approved it', dedupeKey: 'k1' });
    check(await sendDigests(Date.now() + 30 * MIN) === 0 && await sendDigests(Date.now() + 61 * MIN) === 1, 'hourly waits an hour');
    await setBatchSetting(String(cal._id), 'off');
    await notify(String(cal._id), 'approval_decision', { title: 'Sam approved another', dedupeKey: 'k2' });
    check(await Notification.countDocuments({ userId: cal._id, emailPending: true }) === 0 && await Notification.countDocuments({ userId: cal._id, dedupeKey: 'k2' }) === 1, 'off: inbox only, no email waiting');

    await notify(A, 'comment_reply', { title: 'My own reply', dedupeKey: 'self', actorId: A });
    check(await Notification.countDocuments({ userId: ana._id, dedupeKey: 'self' }) === 0, 'never told about your own action');
    await applyUnsubscribe({ t: 'batch', userId: A });
    check((await User.findById(A).lean<{ notificationPrefs?: { batch?: string } }>())?.notificationPrefs?.batch === 'off', 'the one-click unsubscribe turns batches off');
  } finally {
    await Promise.all([Notification.deleteMany({}), User.deleteMany({ email: /\.dg@example\.test$/ })]);
    fs.rmSync(outbox, { recursive: true, force: true });
    await closeCheckDb();
  }
  process.stdout.write(`${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { process.stdout.write(`FAIL crashed ${(e as Error).stack}\n`); process.exit(1); });
