/**
 * Meeting follow-ups against a real local Mongo and Redis
 * (services/meetingFollowUp.ts, services/meetingReminders.ts,
 * services/meetingReminderSend.ts, queues/meetingReminderQueue.ts): who can be
 * emailed (not the host, not a guest), the host's email landing in the outbox
 * with Reply-To the host and a one-click stop link, the stop link stopping the
 * next one, a reminder turned on getting one delayed job and turned off losing
 * it, an edit moving it, and the send going once, only for an open item.
 *
 *   run:   npx tsx src/services/__checks__/meeting-followups-db.check.ts
 *   needs: a local mongod on :27017 (a database of its own, utils/__checks__/checkDb) and Redis. Mail goes
 *          to a throwaway outbox folder (EMAIL_MODE=outbox), never sent. Uses
 *          throwaway users on example.test and removes everything it made.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const outbox = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-meeting-outbox-'));
process.env.EMAIL_MODE = 'outbox';
process.env.EMAIL_OUTBOX_DIR = outbox;

import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import { closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail).slice(0, 400)}`}\n`);
}

const DAY = 86400_000;
const iso = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

async function main(): Promise<void> {
  await openCheckDb('meeting-followups');
  const User = (await import('../../models/User')).default;
  const Meeting = (await import('../../models/Meeting')).default;
  const { EmailSuppression } = await import('../../models/EmailSuppression');
  const fu = await import('../meetingFollowUp');
  const rem = await import('../meetingReminders');
  const { sendMeetingReminder } = await import('../meetingReminderSend');
  const { applyUnsubscribe } = await import('../email/unsubscribe');
  const { readOutbox } = await import('../emailOutbox');
  const q = await import('../../queues/meetingReminderQueue');
  const { reminderJobId } = await import('../../utils/meetingReminderRules');

  const tag = Date.now().toString(36);
  const [host, sam, guest] = await User.create([
    { name: 'Riya Host', email: `riya-${tag}@example.test`, provider: 'local', emailVerified: true },
    { name: 'Sam Lee', email: `sam-${tag}@example.test`, provider: 'local', emailVerified: true },
    { name: 'Guest', email: `guest-${tag}@guest.cue.invalid`, provider: 'guest', emailVerified: true },
  ]);
  const ids = [host, sam, guest].map((u) => String(u._id));
  const due = iso(Date.now() + 3 * DAY);
  const m = await Meeting.create({
    sessionId: new mongoose.Types.ObjectId(), userId: host._id, name: 'Weekly sync', status: 'ended', startedAt: new Date(),
    people: [{ userId: ids[0], name: 'Riya Host' }, { userId: ids[1], name: 'Sam Lee' }, { userId: ids[2], name: 'Guest' }],
    notes: {
      summary: 'Budget.', decisions: [], source: 'edited', writtenAt: new Date(),
      actions: [
        { id: 'a1', text: 'Send the budget', owner: 'Sam Lee', ownerUserId: ids[1], due, done: false },
        { id: 'a2', text: 'Guest task', owner: 'Guest', ownerUserId: ids[2], due, done: false },
      ],
    },
  });
  try {
    const recipients = await fu.recipientsOf(m);
    check(recipients.length === 2 && !recipients.some((r) => r.userId === ids[0]), 'the host is not a recipient', recipients);
    check(recipients.find((r) => r.userId === ids[1])?.canEmail === true && recipients.find((r) => r.userId === ids[2])?.canEmail === false, 'a guest cannot be ticked', recipients);
    check(fu.unknownRecipient([ids[2]], recipients) === ids[2] && fu.unknownRecipient([ids[1]], recipients) === null, 'only emailable people pass');

    const body = { subject: 'Notes from Weekly sync', body: 'Hi Sam,\n\n- Send the budget', to: [ids[1]] };
    await fu.saveFollowUp(m, body, 'edited');
    check(readOutbox(outbox).length === 0, 'saving the draft sends nothing');
    const sent = await fu.sendFollowUp(m, body);
    const mail = readOutbox(outbox, sam.email);
    check(sent.results[0]?.status === 'sent' && mail.length === 1, 'send writes one email per ticked person', sent.results);
    check(mail[0]?.replyTo === host.email && mail[0]?.kind === 'meeting_followup', 'Reply-To is the host', mail[0]);
    check(Boolean(mail[0]?.headers?.['List-Unsubscribe']) && (mail[0]?.text ?? '').includes('- Send the budget'), 'stop link header and the host\'s words', mail[0]);
    const stored = await Meeting.findById(m._id).select('followUp').lean();
    check(Boolean(stored?.followUp?.sentAt) && stored?.followUp?.sentTo?.[0] === ids[1], 'sent time and recipients stored');

    await applyUnsubscribe({ t: 'meeting', email: sam.email });
    const again = await fu.sendFollowUp(m, body);
    check(again.results[0]?.status === 'stopped' && readOutbox(outbox, sam.email).length === 1, 'after the stop link the next one is stopped', again.results);
    await EmailSuppression.deleteOne({ email: sam.email.toLowerCase() });

    // Reminders.
    const fresh = await Meeting.findById(m._id);
    check(await rem.setReminder(fresh!, 'a2', true) === 'guest-owner', 'no reminder for a guest owner');
    const on = await rem.setReminder(fresh!, 'a1', true);
    check(Array.isArray(on) && on.length === 1 && on[0].due === due, 'reminder stored', on);
    const r = Array.isArray(on) ? on[0] : null;
    const job = r ? await q.meetingReminderQueue.getJob(reminderJobId(String(m._id), r)) : null;
    check(Boolean(job) && Number(job?.opts.delay) > DAY, 'one delayed job until the due morning', job?.opts);

    await Meeting.updateOne({ _id: m._id, 'notes.actions.id': 'a1' }, { $set: { 'notes.actions.$.due': iso(Date.now() + 5 * DAY) } });
    await rem.syncReminders(m._id);
    const movedRow = await Meeting.findById(m._id).select('reminders').lean();
    check(movedRow?.reminders.length === 1 && movedRow.reminders[0].due === iso(Date.now() + 5 * DAY), 'a moved due date moves the reminder', movedRow?.reminders);
    check(r ? !(await q.meetingReminderQueue.getJob(reminderJobId(String(m._id), r))) : false, 'the old job is gone');

    const offRows = await rem.setReminder((await Meeting.findById(m._id))!, 'a1', false);
    check(Array.isArray(offRows) && offRows.length === 0, 'turned off');

    // Sending: put a reminder that is due now and run the job body directly.
    const at = new Date(Date.now() - 60_000);
    await Meeting.updateOne({ _id: m._id }, { $set: { reminders: [{ actionId: 'a1', ownerUserId: ids[1], due: iso(Date.now() + 5 * DAY), at }] } });
    const job1 = { meetingId: String(m._id), actionId: 'a1', at: at.getTime() };
    check(await sendMeetingReminder(job1) === 'sent', 'due reminder sends');
    check(await sendMeetingReminder(job1) === 'gone', 'a second run sends nothing');
    const rmail = readOutbox(outbox, sam.email).filter((x) => x.kind === 'meeting_reminder');
    check(rmail.length === 1 && rmail[0].subject === 'Due today: Send the budget', 'one reminder email to the owner', rmail.map((x) => x.subject));

    const at2 = new Date(Date.now() - 120_000);
    await Meeting.updateOne({ _id: m._id }, { $set: { reminders: [{ actionId: 'a1', ownerUserId: ids[1], due: iso(Date.now() + 5 * DAY), at: at2 }], 'notes.actions.0.done': true } });
    check(await sendMeetingReminder({ ...job1, at: at2.getTime() }) === 'changed', 'a ticked item sends nothing');
    check(((await Meeting.findById(m._id).select('reminders').lean())?.reminders.length ?? -1) === 0, 'and its reminder is dropped');
  } finally {
    await Meeting.deleteOne({ _id: m._id });
    await User.deleteMany({ _id: { $in: ids } });
    await EmailSuppression.deleteMany({ email: { $in: [host.email, sam.email].map((e) => e.toLowerCase()) } });
    await q.meetingReminderQueue.close();
    await closeCheckDb();
    fs.rmSync(outbox, { recursive: true, force: true });
  }
  process.stdout.write(`${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((e: Error) => { process.stdout.write(`FAIL ${e.stack}\n`); process.exit(1); });
