import mongoose from 'mongoose';
import { Approval, type ApprovalKind } from '../../models/Approval';
import { APPROVER_ROLES, dueStage, DUE_SOON_MS, type ApprovalStatus } from '../../utils/approvalRules';
import { logger } from '../../utils/logger';
import { notify } from '../notify';
import { approvalTarget, roleOf, workspaceRules } from './target';
import { canInProject } from '../workspaceAccess';
import type { WorkspaceRole } from '../../utils/workspaceRoles';

/**
 * Due-date reminders on approval requests (Ziflow's and Filestage's review
 * deadlines): the approvers still waiting hear once the day before ("Due
 * tomorrow"), and again once it is overdue, when the asker hears too. Each
 * goes once per round: the row is claimed by a conditional write on
 * `dueSent` before anyone is told, so two workers never both send. A request
 * that was decided, withdrawn or reopened is no longer In review and gets
 * nothing (cancelled when decided). Runs in the collab tick
 * (services/collabTick.ts).
 */

type Id = mongoose.Types.ObjectId;
const BATCH = 100;

interface DueRow {
  _id: Id; kind: ApprovalKind; targetId: Id; status: ApprovalStatus; round: number; dueAt: Date;
  requestedBy?: Id | null; approvers?: Array<{ userId: Id; decision: string }>; dueSent?: { soon?: number; late?: number };
}

const dayText = (d: Date): string => d.toLocaleString('en-US', { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC', timeZoneName: 'short' });

async function remind(row: DueRow, stage: 'soon' | 'late'): Promise<boolean> {
  const field = stage === 'soon' ? 'dueSent.soon' : 'dueSent.late';
  const claimed = await Approval.updateOne({ _id: row._id, status: 'in_review', round: row.round, [field]: { $ne: row.round } }, { $set: { [field]: row.round } });
  if (claimed.modifiedCount !== 1) return false;
  const t = await approvalTarget(row.kind, String(row.targetId));
  if (!t) return false;
  // Only people still allowed: approvers whose workspace role may still approve, and an asker who can still open it.
  const ws = await workspaceRules(t.workspaceId);
  const waiting = (row.approvers ?? []).filter((a) => a.decision === 'pending').map((a) => String(a.userId))
    .filter((id) => APPROVER_ROLES.includes(roleOf(ws, id) as WorkspaceRole));
  const asker = stage === 'late' && row.requestedBy && (await canInProject(String(row.requestedBy), t.projectId, 'view')) ? [String(row.requestedBy)] : [];
  const people = [...new Set([...waiting, ...asker])];
  const title = stage === 'soon' ? `Due soon: approve ${t.title}` : `Overdue: approval of ${t.title}`;
  const body = stage === 'soon' ? `It was asked for by ${dayText(row.dueAt)}.` : `It was due ${dayText(row.dueAt)} and is still waiting for a decision.`;
  for (const userId of people) {
    await notify(userId, 'approval_due', { title, body, link: t.appLink, dedupeKey: `approval_due:${String(row._id)}:${row.round}:${stage}:${userId}` });
  }
  return true;
}

/** One pass: every open request due within a day, or past due, that has not had that reminder this round. */
export async function sendDueReminders(now = Date.now()): Promise<number> {
  const at = new Date(now);
  // Only rows still owed a reminder this round, so rows already reminded never crowd out the batch.
  const owed = { $or: [
    { dueAt: { $lte: at }, $expr: { $ne: ['$dueSent.late', '$round'] } },
    { dueAt: { $gt: at, $lte: new Date(now + DUE_SOON_MS) }, $expr: { $and: [{ $ne: ['$dueSent.soon', '$round'] }, { $ne: ['$dueSent.late', '$round'] }] } },
  ] };
  const rows = await Approval.find({ status: 'in_review', ...owed })
    .select('kind targetId status round dueAt requestedBy approvers dueSent').limit(BATCH).lean<DueRow[]>();
  let sent = 0;
  for (const row of rows) {
    const stage = dueStage({ status: row.status, dueAt: row.dueAt, round: row.round, sent: row.dueSent }, now);
    if (stage === 'none') continue;
    try {
      if (await remind(row, stage)) sent++;
    } catch (error) {
      logger.warn('Approval due reminder failed', { approvalId: String(row._id), error: (error as Error).message });
    }
  }
  return sent;
}
