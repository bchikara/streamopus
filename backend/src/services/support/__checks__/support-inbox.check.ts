/**
 * The staff inbox against a real local Mongo (services/support/supportInbox.ts,
 * supportAudit.ts, statusNotices.ts): the waiting clock through replies and
 * follow-ups, views and their order, assign, notes kept out of the person's
 * view, close and reopen, audit lines, the backfill for older threads, and
 * status notices (one active, history after resolve). Sends nothing.
 *
 *   run:   npx tsx src/services/support/__checks__/support-inbox.check.ts
 *   needs: a local mongod on :27017 (a database of its own, utils/__checks__/checkDb). Uses throwaway ids
 *          and removes its rows at the end.
 */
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

const oid = (): string => String(new mongoose.Types.ObjectId());

async function main(): Promise<void> {
  await openCheckDb('support-inbox');
  const { SupportThread } = await import('../../../models/SupportThread');
  const { SupportAudit } = await import('../../../models/SupportAudit');
  const { StatusNotice } = await import('../../../models/StatusNotice');
  await Promise.all([SupportThread.init(), SupportAudit.init(), StatusNotice.init()]);
  const s = await import('../supportThreads');
  const inbox = await import('../supportInbox');
  const { audit, auditOf } = await import('../supportAudit');
  const notices = await import('../statusNotices');

  const person = oid();
  const staffA = oid();
  const staffB = oid();
  const made: string[] = [];
  const before = await StatusNotice.findOne({ resolvedAt: null }).lean();
  try {
    const older = await s.createThread(person, { body: 'First problem' });
    made.push(String(older._id));
    await SupportThread.updateOne({ _id: older._id }, { $set: { waitingSince: new Date(Date.now() - 30 * 3600_000) } });
    const t = await s.createThread(person, { body: 'Camera black' });
    const id = String(t._id);
    made.push(id);
    check(!!t.waitingSince, 'a new thread starts the clock');

    const waiting = await inbox.listInbox('waiting', staffA, 24);
    const mine = waiting.rows.filter((r) => made.includes(r.id));
    check(mine.length === 2 && mine[0].id === String(older._id), 'waiting view: longest wait first');
    check(mine[0].sla === 'breached' && mine[1].sla === 'ok', 'SLA chips from the clock', mine.map((r) => r.sla));
    check(waiting.counts.waiting >= 2 && waiting.counts.closed === -1, 'counts for open views only');

    const first = (await SupportThread.findById(id))!.waitingSince!.getTime();
    await s.appendPersonMessage(person, id, 'Still black');
    check((await SupportThread.findById(id))!.waitingSince!.getTime() === first, 'a follow-up does not reset the clock');

    check(await inbox.assign(id, staffA), 'assigned');
    check((await inbox.listInbox('mine', staffA, 24)).rows.some((r) => r.id === id), 'shows under Mine for the assignee');
    check(!(await inbox.listInbox('mine', staffB, 24)).rows.some((r) => r.id === id), 'not under Mine for someone else');
    check(!(await inbox.listInbox('unassigned', staffB, 24)).rows.some((r) => r.id === id), 'no longer unassigned');

    check(await inbox.addNote(id, staffA, 'Probably the Mac camera permission'), 'note added');
    const replied = await s.addTeamReply(id, 'Open System Settings > Privacy', false, staffA);
    check(replied?.waitingSince === null && !!replied?.firstReplyAt, 'reply stops the clock and stamps the first reply');
    const view = await inbox.staffThread(id, 24);
    check(view?.notes.length === 1 && view.notes[0].body.includes('permission'), 'staff view has the note');
    check(view?.messages[view.messages.length - 1].staff?.id === staffA, 'staff view knows who replied');
    check(view?.row.state === 'answered' && view.row.sla === 'none', 'answered: no chip');
    const personSees = JSON.stringify(s.threadView((await s.getOwnThread(person, id))!));
    check(!personSees.includes('permission') && !personSees.includes(staffA), "person's view: no note, no staff id");

    const closed = await inbox.setStatus(id, 'closed');
    check(closed?.status === 'closed' && closed.waitingSince === null && !!closed.resolvedAt, 'closed, with its resolution time stamped');
    const closedRow = (await inbox.listInbox('closed', staffA, 24)).rows.find((r) => r.id === id);
    check(!!closedRow && closedRow.firstResponseMins === 0 && closedRow.resolutionMins === 0 && closedRow.overdue === false, 'in Closed, with first response and resolution minutes', closedRow);
    const stats = await inbox.inboxStats(24);
    check(stats.conversations >= 1 && stats.medianFirstResponseMins === 0 && stats.withinPromisePct === 100, 'summary counts the reply', stats);
    await s.appendPersonMessage(person, id, 'Back again', undefined, 'email');
    const reopened = await SupportThread.findById(id);
    check(reopened?.status === 'open' && !!reopened.waitingSince && reopened.messages[reopened.messages.length - 1].via === 'email', 'an emailed follow-up reopens and restarts the clock');
    check(!reopened?.resolvedAt, 'reopening clears the resolution time');
    check(s.threadView(reopened!).waitingSince !== null && s.threadView(reopened!).lastReplyMins === 0, 'person view: waiting again, the last reply time kept');
    // Overdue: a person waiting past the promise is marked on the row and counted.
    await SupportThread.updateOne({ _id: id }, { $set: { waitingSince: new Date(Date.now() - 30 * 3600_000) } });
    const late = (await inbox.listInbox('waiting', staffA, 24)).rows.find((r) => r.id === id);
    check(late?.overdue === true && late.sla === 'breached', 'overdue row is marked', late);
    check((await inbox.inboxStats(24)).overdue >= 1, 'summary counts it overdue');

    const legacy = await SupportThread.collection.insertOne({
      userId: new mongoose.Types.ObjectId(person), role: 'other', status: 'open', notes: [],
      messages: [{ _id: new mongoose.Types.ObjectId(), from: 'person', body: 'old', createdAt: new Date(Date.now() - 3600_000) }],
      createdAt: new Date(), updatedAt: new Date(),
    });
    made.push(String(legacy.insertedId));
    await inbox.backfillWaitingSince();
    check(!!(await SupportThread.findById(legacy.insertedId))?.waitingSince, 'older thread gets its clock from its messages');

    await audit(staffA, 'view', id);
    await audit(staffA, 'assign', id, `assigned:${staffA}`);
    const lines = await auditOf(id);
    check(lines.length === 2 && lines[0].action === 'assign' && lines[0].actorId === staffA, 'audit lines newest first with the actor');
    check(!JSON.stringify(lines).includes('Camera'), 'audit holds no message text');

    const n1 = await notices.postNotice('degraded', 'Uploads are slow', staffA);
    const n2 = await notices.postNotice('outage', 'Live studio down', staffB);
    check((await notices.activeNotice())?.body === n2.body && n1.level === 'degraded', 'one active notice: the latest');
    check(await notices.resolveNotice(), 'resolved');
    check((await notices.activeNotice()) === null, 'nothing active after resolve');
    const hist = await notices.noticeHistory();
    check(hist.some((h) => h.body === 'Live studio down' && !!h.resolvedAt) && hist.some((h) => h.body === 'Uploads are slow'), 'both in the history');
    check(!!(await StatusNotice.findOne({ body: 'Live studio down' }))?.purgeAt, 'resolved notice has its purge date');
  } finally {
    await SupportThread.deleteMany({ _id: { $in: made } });
    await SupportAudit.deleteMany({ actorId: { $in: [staffA, staffB] } });
    await StatusNotice.deleteMany({ createdBy: { $in: [staffA, staffB] } });
    if (before) await StatusNotice.updateOne({ _id: before._id }, { $set: { resolvedAt: null, purgeAt: null } });
    await closeCheckDb();
  }
  process.stdout.write(`${passed} passed, ${failed} failed\n`);
  if (failed) process.exit(1);
}

main().catch((e: unknown) => { process.stdout.write(`FAIL crashed ${(e as Error).message}\n`); process.exit(1); });
