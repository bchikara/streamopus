import mongoose from 'mongoose';
import { Comment } from '../../models/Comment';
import { ShareLink } from '../../models/ShareLink';
import { Approval } from '../../models/Approval';
import { dropActivityOf } from './shareActivity';

/**
 * Review comments and links go with what they are about (docs/legal/DATA_RETENTION.md):
 * a take, show, edit or export deleted takes its comments and links; an export
 * deleted takes its links (the edit's comments stay with the edit). Approvals
 * (models/Approval.ts) and link activity (models/ShareActivity.ts) go the same
 * way: with their export, take, edit or show.
 */

type Id = mongoose.Types.ObjectId;

export async function purgeReviewOf(filter: { recordingId: Id | string } | { projectId: Id | string } | { editId: Id | string }): Promise<void> {
  const shareIds = await ShareLink.find(filter).distinct('_id');
  await Promise.all([Comment.deleteMany(filter), ShareLink.deleteMany(filter), Approval.deleteMany(filter), dropActivityOf({ shareIds })]);
}

export async function purgeLinksOfExports(ids: Id[]): Promise<void> {
  if (!ids.length) return;
  const shareIds = await ShareLink.find({ exportId: { $in: ids } }).distinct('_id');
  await Promise.all([ShareLink.deleteMany({ exportId: { $in: ids } }), Approval.deleteMany({ kind: 'export', targetId: { $in: ids } }), dropActivityOf({ shareIds })]);
}

/**
 * An account deleted: comments and links on their own work go; comments they
 * wrote on someone else's work stay for that owner under "Former member"
 * (the account id removed), and they leave every link's member list. On
 * approvals of the team's work they stay as names in the history, without
 * the account id, and leave the open approver lists.
 */
export async function forgetReviewOf(uid: Id): Promise<void> {
  await Promise.all([
    Comment.deleteMany({ ownerId: uid }),
    ShareLink.deleteMany({ ownerId: uid }),
    dropActivityOf({ ownerId: uid }),
    Comment.updateMany({ 'author.userId': uid }, { $unset: { 'author.userId': 1 }, $set: { 'author.name': 'Former member' } }),
    Comment.updateMany({ mentions: uid }, { $pull: { mentions: uid } }),
    ShareLink.updateMany({ 'members.userId': uid }, { $pull: { members: { userId: uid } } }),
    Approval.updateMany({ requestedBy: uid }, { $set: { requestedBy: null } }),
    Approval.updateMany({ 'approvers.userId': uid }, { $pull: { approvers: { userId: uid } } }),
    Approval.updateMany({ 'history.by': uid }, { $set: { 'history.$[h].by': null, 'history.$[h].name': 'Former member' } }, { arrayFilters: [{ 'h.by': uid }] }),
  ]);
}
