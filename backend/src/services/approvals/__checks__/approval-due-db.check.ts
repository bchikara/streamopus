/**
 * Approval due dates against a real local Mongo (services/approvals/flow.ts
 * dueAt, services/approvals/dueReminders.ts): a request carries its due
 * date, a bad one is refused, the approvers still waiting hear the day
 * before and again when overdue (the asker then too), each once per round,
 * and a decided request gets nothing.
 *
 *   run:   npx tsx src/services/approvals/__checks__/approval-due-db.check.ts
 *   needs: CHECK_MONGO_URI (its own database). Mail goes to a throwaway outbox.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const outbox = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-approval-due-outbox-'));
process.env.EMAIL_MODE = 'outbox';
process.env.EMAIL_OUTBOX_DIR = outbox;

import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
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
const H = 3600_000;

async function main(): Promise<void> {
  await openCheckDb('approval-due');
  const User = (await import('../../../models/User')).default;
  const { Workspace } = await import('../../../models/Workspace');
  const { Project, Recording } = await import('../../../models/Project');
  const { Approval } = await import('../../../models/Approval');
  const { Notification } = await import('../../../models/Notification');
  await Promise.all([Approval.init(), Notification.init()]);
  const flow = await import('../flow');
  const { sendDueReminders } = await import('../dueReminders');
  const mk = (name: string, email: string) => User.create({ name, email, provider: 'local', emailVerified: true });
  const [ana, ben, cal] = await Promise.all([mk('Ana Due', 'ana.due@example.test'), mk('Ben Due', 'ben.due@example.test'), mk('Cal Due', 'cal.due@example.test')]);
  const [A, B, C] = [String(ana._id), String(ben._id), String(cal._id)];
  // Each email at once here; batching is pinned in services/__checks__/notify-digest-db.check.ts.
  await User.updateMany({ _id: { $in: [ana._id, ben._id, cal._id] } }, { $set: { 'notificationPrefs.batch': 'immediate' } });
  const now = new Date();
  const ws = await Workspace.create({ name: 'Due team', ownerId: ana._id, members: [{ userId: ana._id, role: 'owner', joinedAt: now }, { userId: ben._id, role: 'editor', joinedAt: now }, { userId: cal._id, role: 'editor', joinedAt: now }] });
  const show = await Project.create({ userId: ana._id, workspaceId: ws._id, name: 'Due show' });
  const [t1, t2] = await Promise.all([Recording.create({ projectId: show._id, name: 'T1', duration: 5, status: 'ready' }), Recording.create({ projectId: show._id, name: 'T2', duration: 5, status: 'ready' })]);
  const count = (u: unknown) => Notification.countDocuments({ userId: u, kind: 'approval_due' });
  try {
    check((await refusal(flow.requestApproval(B, 'take', String(t1._id), { approvers: [A], dueAt: new Date(Date.now() + 60_000).toISOString() }))) === 400, 'a due date under an hour away is refused');
    await flow.requestApproval(B, 'take', String(t1._id), { approvers: [A, C], dueAt: new Date(Date.now() + 2 * H).toISOString() });
    const l = await flow.loadFor(B, 'take', String(t1._id));
    const view = await flow.viewApproval(l.t, l.row);
    check(Boolean(view.dueAt) && view.overdue === false, 'the view carries the due date', view.dueAt);
    await flow.decideApproval(C, 'take', String(t1._id), { decision: 'approved' });

    check(await sendDueReminders() === 1, 'one request is due within a day');
    check(await count(ana._id) === 1 && await count(cal._id) === 0, 'only the approver still waiting hears');
    check(await sendDueReminders() === 0, 'the day-before reminder goes once');

    const late = Date.now() + 3 * H;
    check(await sendDueReminders(late) === 1, 'overdue sends again');
    check(await count(ana._id) === 2 && await count(ben._id) === 1, 'overdue: the approver and the asker hear');
    check(await sendDueReminders(late) === 0, 'overdue goes once a round');
    const row = await Approval.findOne({ kind: 'take', targetId: t1._id }).lean<{ dueSent?: { soon?: number; late?: number } }>();
    check(row?.dueSent?.soon === 1 && row.dueSent.late === 1, 'sent rounds are stored', row?.dueSent);

    // Former members hear nothing: Cal leaves, then a new request to Cal and Ana falls due.
    const t3 = await Recording.create({ projectId: show._id, name: 'T3', duration: 5, status: 'ready' });
    await flow.requestApproval(B, 'take', String(t3._id), { approvers: [A, C], dueAt: new Date(Date.now() + 2 * H).toISOString() });
    await Workspace.updateOne({ _id: ws._id }, { $pull: { members: { userId: cal._id } } });
    const calBefore = await count(cal._id);
    await sendDueReminders();
    check(await count(cal._id) === calBefore, 'an approver who left the workspace gets no reminder');
    check(await count(ana._id) === 3, 'the approver still in it does');
    await Workspace.updateOne({ _id: ws._id }, { $pull: { members: { userId: ben._id } } });
    const benBefore = await count(ben._id);
    await sendDueReminders(late);
    check(await count(ben._id) === benBefore, 'an asker who lost access hears nothing when it is overdue');

    await Workspace.updateOne({ _id: ws._id }, { $push: { members: { userId: ben._id, role: 'editor', joinedAt: new Date() } } });
    await flow.requestApproval(B, 'take', String(t2._id), { approvers: [A], dueAt: new Date(Date.now() + 2 * H).toISOString() });
    await flow.decideApproval(A, 'take', String(t2._id), { decision: 'approved' });
    check(await sendDueReminders(late) === 0, 'a decided request gets no reminder');
    const mail = fs.readdirSync(outbox).map((f) => JSON.parse(fs.readFileSync(path.join(outbox, f), 'utf8')) as { to: string; subject: string });
    check(mail.some((m) => m.to === 'ana.due@example.test' && /Overdue/.test(m.subject)), 'the overdue reminder is emailed by default');
  } finally {
    await Promise.all([
      Approval.deleteMany({ workspaceId: ws._id }), Notification.deleteMany({ userId: { $in: [ana._id, ben._id, cal._id] } }),
      Recording.deleteMany({ projectId: show._id }), Project.deleteMany({ _id: show._id }), Workspace.deleteMany({}), User.deleteMany({ email: /\.due@example\.test$/ }),
    ]);
    fs.rmSync(outbox, { recursive: true, force: true });
    await closeCheckDb();
  }
  process.stdout.write(`${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { process.stdout.write(`FAIL crashed ${(e as Error).stack}\n`); process.exit(1); });
