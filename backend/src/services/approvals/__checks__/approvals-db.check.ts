/**
 * Approvals and the activity log against a real local Mongo
 * (services/approvals/, services/activity.ts): asking named members, who may
 * decide, Approved locking the export, the "require approval" download gate,
 * reopening, the notifications (inbox + outbox email), and the log's folding
 * of saves, once-only takes and workspace scope.
 *
 *   run:   npx tsx src/services/approvals/__checks__/approvals-db.check.ts
 *   needs: a local mongod on :27017 (a database of its own, utils/__checks__/checkDb). Mail goes to a
 *          throwaway outbox folder (EMAIL_MODE=outbox), never sent. Uses
 *          throwaway users on example.test and removes everything it made.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const outbox = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-approval-outbox-'));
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

const settle = () => new Promise((r) => setTimeout(r, 400));

type Flow = typeof import('../flow');
type Gates = typeof import('../gates');
interface People { ana: string; ben: string; cat: string; dan: string }

async function approvalFlow(flow: Flow, gates: Gates, p: People, exportId: string): Promise<void> {
  check((await refusal(flow.loadFor(p.dan, 'export', exportId))) === 404, 'someone outside the workspace cannot even see it');
  check((await refusal(flow.requestApproval(p.cat, 'export', exportId, { approvers: [p.ana] }))) === 403, 'a viewer cannot ask for approval');
  check((await refusal(flow.requestApproval(p.ben, 'export', exportId, { approvers: [p.cat] }))) === 400, 'a viewer cannot be named');
  check((await refusal(flow.requestApproval(p.ben, 'export', exportId, { approvers: [p.ben] }))) === 400, 'the maker cannot name themselves');
  check((await refusal(flow.requestApproval(p.ben, 'export', exportId, { approvers: [], viaLink: true }))) === 409, 'links need an open comment link first');
  await flow.requestApproval(p.ben, 'export', exportId, { approvers: [p.ana], note: 'Final cut for Friday' });
  let l = await flow.loadFor(p.ben, 'export', exportId);
  check(l.state.status === 'in_review', 'the request puts it In review');
  check((await refusal(flow.decideApproval(p.cat, 'export', exportId, { decision: 'approved' }))) === 403, 'someone not asked cannot decide');
  check((await refusal(flow.decideApproval(p.ana, 'export', exportId, { decision: 'changes_requested' }))) === 400, 'asking for changes needs a note');
  await flow.decideApproval(p.ana, 'export', exportId, { decision: 'changes_requested', note: 'Trim the intro' });
  check((await flow.loadFor(p.ben, 'export', exportId)).state.status === 'changes_requested', 'changes requested');
  await flow.requestApproval(p.ben, 'export', exportId, { approvers: [p.ana] });
  await flow.decideApproval(p.ana, 'export', exportId, { decision: 'approved', note: 'Good to go' });
  l = await flow.loadFor(p.ben, 'export', exportId);
  check(l.state.status === 'approved' && l.row?.round === 2, 'approved on the second round', l.row?.round);
  check(await gates.isApproved('export', exportId), 'the approved export is locked');
  check((await refusal(flow.requestApproval(p.ben, 'export', exportId, { approvers: [p.ana] }))) === 409, 'an approved version cannot be sent again');
  check((await refusal(flow.reopenApproval(p.ben, 'export', exportId, ''))) === 403, 'an editor cannot reopen');
  const view = await flow.viewApproval(l.t, l.row);
  check(view.history.length >= 4 && view.approvers[0]?.name === 'Ana Check', 'history and names are shown');
}

async function notificationsAndGate(gates: Gates, p: People, exportId: string, draftId: string, workspaceId: string): Promise<void> {
  const { Notification } = await import('../../../models/Notification');
  check(await Notification.countDocuments({ userId: p.ana, kind: 'approval_request' }) === 2, 'the approver is told once per round');
  check(await Notification.countDocuments({ userId: p.ben, kind: 'approval_decision' }) === 2, 'the maker hears each decision');
  const mail = fs.readdirSync(outbox).map((f) => JSON.parse(fs.readFileSync(path.join(outbox, f), 'utf8')) as { to: string; subject: string });
  check(mail.some((m) => m.to === 'ana.ap@example.test' && /asked you to approve/.test(m.subject)), 'the request is emailed (outbox)');
  const { Workspace } = await import('../../../models/Workspace');
  check((await gates.downloadAllowed(p.ben, { _id: draftId, projectId: await projectOf(draftId) })).ok, 'without the setting a draft downloads');
  await Workspace.updateOne({ _id: workspaceId }, { $set: { 'settings.requireApproval': true } });
  check(!(await gates.downloadAllowed(p.ben, { _id: draftId, projectId: await projectOf(draftId) })).ok, 'with it an editor cannot download a draft');
  check((await gates.downloadAllowed(p.ana, { _id: draftId, projectId: await projectOf(draftId) })).ok, 'the owner still can');
  check((await gates.downloadAllowed(p.ben, { _id: exportId, projectId: await projectOf(exportId) })).ok, 'an approved export downloads');
}

async function projectOf(exportId: string): Promise<unknown> {
  const { Export } = await import('../../../models/Project');
  return (await Export.findById(exportId).select('projectId').lean<{ projectId: unknown }>())?.projectId ?? null;
}

async function activityLog(p: People, workspaceId: string, showId: string, otherWs: string): Promise<void> {
  const act = await import('../../activity');
  const { Activity } = await import('../../../models/Activity');
  await act.recordActivity({ actorId: p.ben, action: 'edit.saved', target: { kind: 'edit', id: 'e1', name: 'Cut' }, where: { projectId: showId } });
  await act.recordActivity({ actorId: p.ben, action: 'edit.saved', target: { kind: 'edit', id: 'e1', name: 'Cut' }, where: { projectId: showId } });
  await act.recordActivity({ actorId: p.ana, action: 'edit.saved', target: { kind: 'edit', id: 'e1', name: 'Cut' }, where: { projectId: showId } });
  const saves = await Activity.find({ workspaceId, action: 'edit.saved' }).lean<Array<{ actorId: unknown; count: number }>>();
  check(saves.length === 2 && saves.some((s) => String(s.actorId) === p.ben && s.count === 2), 'two saves by one person fold into one line; another person gets their own', saves);
  await act.recordActivity({ actorId: p.ben, action: 'take.created', target: { kind: 'take', id: 't1', name: 'Take' }, where: { projectId: showId } });
  await act.recordActivity({ actorId: p.ana, action: 'take.created', target: { kind: 'take', id: 't1', name: 'Take' }, where: { projectId: showId } });
  check(await Activity.countDocuments({ workspaceId, action: 'take.created', 'target.id': 't1' }) === 1, 'a take is created once, however many uploads say so');
  const { parseActivityQuery } = await import('../../../utils/activityRules');
  const page = await act.listActivity({ workspaceId: new mongoose.Types.ObjectId(workspaceId) }, parseActivityQuery({}), { userId: '', managesPeople: true });
  check(page.entries.some((e) => e.action === 'approval.approved') && page.entries.some((e) => e.action === 'approval.requested'), 'approvals are in the log');
  const other = await act.listActivity({ workspaceId: new mongoose.Types.ObjectId(otherWs) }, parseActivityQuery({}), { userId: '', managesPeople: true });
  check(other.entries.length === 0, 'another workspace sees none of it');
  const byBen = await act.listActivity({ workspaceId: new mongoose.Types.ObjectId(workspaceId) }, parseActivityQuery({ actor: p.ben, type: 'edit' }), { userId: '', managesPeople: true });
  check(byBen.entries.length === 1 && byBen.entries[0].actor.name === 'Ben Check', 'filters by person and type');
  const show = await act.listActivity({ projectId: new mongoose.Types.ObjectId(showId) }, parseActivityQuery({}), { userId: '', managesPeople: false });
  check(show.entries.length > 0 && show.entries.every((e) => e.projectId === showId), 'the show history holds only that show');
}

async function main(): Promise<void> {
  await openCheckDb('approvals');
  const User = (await import('../../../models/User')).default;
  const { Workspace } = await import('../../../models/Workspace');
  const { Project, Recording, Export } = await import('../../../models/Project');
  const { Approval } = await import('../../../models/Approval');
  const { Activity } = await import('../../../models/Activity');
  const { Notification } = await import('../../../models/Notification');
  await Promise.all([Approval.init(), Activity.init(), Workspace.init()]);
  const flow = await import('../flow');
  const gates = await import('../gates');
  const mk = (name: string, email: string) => User.create({ name, email, provider: 'local', emailVerified: true });
  const users = await Promise.all([mk('Ana Check', 'ana.ap@example.test'), mk('Ben Check', 'ben.ap@example.test'), mk('Cat Check', 'cat.ap@example.test'), mk('Dan Check', 'dan.ap@example.test')]);
  const ids = users.map((u) => u._id);
  const p: People = { ana: String(ids[0]), ben: String(ids[1]), cat: String(ids[2]), dan: String(ids[3]) };
  // Each email at once here; batching is pinned in services/__checks__/notify-digest-db.check.ts.
  await User.updateMany({ _id: { $in: ids } }, { $set: { 'notificationPrefs.batch': 'immediate' } });
  const spaces: mongoose.Types.ObjectId[] = [];
  try {
    const now = new Date();
    const team = await Workspace.create({ name: 'Approval team', ownerId: ids[0], members: [{ userId: ids[0], role: 'owner', joinedAt: now }, { userId: ids[1], role: 'editor', joinedAt: now }, { userId: ids[2], role: 'viewer', joinedAt: now }] });
    const other = await Workspace.create({ name: 'Other team', ownerId: ids[3], members: [{ userId: ids[3], role: 'owner', joinedAt: now }] });
    spaces.push(team._id as mongoose.Types.ObjectId, other._id as mongoose.Types.ObjectId);
    const show = await Project.create({ userId: ids[0], workspaceId: team._id, name: 'Approval show' });
    const take = await Recording.create({ projectId: show._id, name: 'Take 1', duration: 10, status: 'ready' });
    const base = { projectId: show._id, recordingId: take._id, editId: new mongoose.Types.ObjectId(), userId: ids[1], format: 'mp4', kind: 'video', status: 'ready' };
    const [x1, x2] = await Promise.all([Export.create({ ...base, name: 'Final' }), Export.create({ ...base, name: 'Rough' })]);
    await approvalFlow(flow, gates, p, String(x1._id));
    await settle();
    await notificationsAndGate(gates, p, String(x1._id), String(x2._id), String(team._id));
    await activityLog(p, String(team._id), String(show._id), String(other._id));
    await flow.reopenApproval(p.ana, 'export', String(x1._id), 'One more pass');
    check(!(await gates.isApproved('export', String(x1._id))), 'an owner reopens it (unlocked)');
  } finally {
    await Promise.all([
      Approval.deleteMany({ workspaceId: { $in: spaces } }),
      Activity.deleteMany({ workspaceId: { $in: spaces } }),
      Notification.deleteMany({ userId: { $in: ids } }),
      Export.deleteMany({ userId: ids[1] }),
      Recording.deleteMany({ name: 'Take 1', projectId: { $in: await Project.find({ userId: ids[0] }).distinct('_id') } }),
      Project.deleteMany({ userId: { $in: ids } }),
      Workspace.deleteMany({ $or: [{ _id: { $in: spaces } }, { personalOf: { $in: ids } }] }),
      User.deleteMany({ _id: { $in: ids } }),
    ]);
    fs.rmSync(outbox, { recursive: true, force: true });
    await closeCheckDb();
  }
  process.stdout.write(`${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { process.stdout.write(`FAIL crashed ${(e as Error).stack}\n`); process.exit(1); });
