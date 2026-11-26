import mongoose from 'mongoose';
import { Comment } from '../../models/Comment';
import { ShareLink } from '../../models/ShareLink';

/**
 * Review comments and links go with what they are about (docs/legal/DATA_RETENTION.md):
 * a take, show, edit or export deleted takes its comments and links; an export
 * deleted takes its links (the edit's comments stay with the edit).
 */

type Id = mongoose.Types.ObjectId;

export async function purgeReviewOf(filter: { recordingId: Id | string } | { projectId: Id | string } | { editId: Id | string }): Promise<void> {
  await Promise.all([Comment.deleteMany(filter), ShareLink.deleteMany(filter)]);
}

export async function purgeLinksOfExports(ids: Id[]): Promise<void> {
  if (ids.length) await ShareLink.deleteMany({ exportId: { $in: ids } });
}

/**
 * An account deleted: comments and links on their own work go; comments they
 * wrote on someone else's work stay for that owner under "Former member"
 * (the account id removed), and they leave every link's member list.
 */
export async function forgetReviewOf(uid: Id): Promise<void> {
  await Promise.all([
    Comment.deleteMany({ ownerId: uid }),
    ShareLink.deleteMany({ ownerId: uid }),
    Comment.updateMany({ 'author.userId': uid }, { $unset: { 'author.userId': 1 }, $set: { 'author.name': 'Former member' } }),
    Comment.updateMany({ mentions: uid }, { $pull: { mentions: uid } }),
    ShareLink.updateMany({ 'members.userId': uid }, { $pull: { members: { userId: uid } } }),
  ]);
}
