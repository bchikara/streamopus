import mongoose from 'mongoose';
import { Approval, type ApprovalKind } from '../../models/Approval';
import { Project } from '../../models/Project';
import { downloadVerdict, type ApprovalStatus, type Verdict } from '../../utils/approvalRules';
import { workspaceIdOfDoc } from '../activity';
import { roleOf, workspaceRules } from './target';

/**
 * Where approvals hold other work back, and the badges lists show:
 * an approved export (or take) is locked against deleting; with the
 * workspace's "Require approval" on, an export downloads only once approved.
 */

type Id = mongoose.Types.ObjectId;

/** Each target's status (absent: Draft). */
export async function approvalStatuses(kind: ApprovalKind, ids: Id[]): Promise<Map<string, ApprovalStatus>> {
  if (!ids.length) return new Map();
  const rows = await Approval.find({ kind, targetId: { $in: ids } }).select('targetId status').lean<Array<{ targetId: Id; status: ApprovalStatus }>>();
  return new Map(rows.map((r) => [String(r.targetId), r.status]));
}

/** Per edit, the status of the approval most recently changed among its exports (the Library's badge). */
export async function editApprovalStatuses(editIds: Id[]): Promise<Map<string, ApprovalStatus>> {
  if (!editIds.length) return new Map();
  const rows = await Approval.find({ kind: 'export', editId: { $in: editIds }, round: { $gt: 0 } }).sort({ updatedAt: -1 }).select('editId status').lean<Array<{ editId: Id; status: ApprovalStatus }>>();
  const out = new Map<string, ApprovalStatus>();
  for (const r of rows) if (!out.has(String(r.editId))) out.set(String(r.editId), r.status);
  return out;
}

export async function isApproved(kind: ApprovalKind, id: unknown): Promise<boolean> {
  if (!mongoose.Types.ObjectId.isValid(String(id))) return false;
  return Boolean(await Approval.exists({ kind, targetId: new mongoose.Types.ObjectId(String(id)), status: 'approved' }));
}

/** Whether any export of this edit is approved (deleting the edit would delete it). */
export async function editHasApproved(editId: unknown): Promise<boolean> {
  if (!mongoose.Types.ObjectId.isValid(String(editId))) return false;
  return Boolean(await Approval.exists({ kind: 'export', editId: new mongoose.Types.ObjectId(String(editId)), status: 'approved' }));
}

/** May this person download this export now? */
export async function downloadAllowed(userId: string, x: { _id: unknown; projectId: unknown }): Promise<Verdict> {
  const show = await Project.findById(x.projectId).select('userId workspaceId').lean<{ userId?: Id; workspaceId?: Id }>();
  const wsId = show ? await workspaceIdOfDoc(show) : null;
  const ws = wsId ? await workspaceRules(wsId) : null;
  if (!ws?.settings?.requireApproval) return { ok: true };
  const row = await Approval.findOne({ kind: 'export', targetId: x._id }).select('status approvers').lean<{ status: ApprovalStatus; approvers?: Array<{ userId: Id }> }>();
  const isApprover = Boolean(row && row.status === 'in_review' && (row.approvers ?? []).some((a) => String(a.userId) === userId));
  return downloadVerdict({ required: true, status: row?.status ?? null, role: roleOf(ws, userId), isApprover });
}
