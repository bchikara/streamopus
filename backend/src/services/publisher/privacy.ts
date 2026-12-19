import mongoose from 'mongoose';
import { PublisherDraft } from '../../models/PublisherDraft';
import { PublisherLog } from '../../models/PublisherLog';
import { PublisherSettings } from '../../models/PublisherSettings';

/**
 * What the Publisher keeps goes with what it is about (docs/legal/DATA_RETENTION.md):
 * a recording takes its drafts and log lines, a connected account its drafts,
 * log lines and settings row, a workspace everything, and a deleted person
 * their drafts and log lines (autopilot they turned on goes back to drafts).
 */

type Id = mongoose.Types.ObjectId;

export async function deletePublisherOfRecording(recordingId: Id | string): Promise<void> {
  await Promise.all([PublisherDraft.deleteMany({ recordingId }), PublisherLog.deleteMany({ recordingId })]);
}

export async function deletePublisherOfAccount(accountId: Id): Promise<void> {
  await Promise.all([
    PublisherDraft.deleteMany({ accountId }), PublisherLog.deleteMany({ accountId }),
    PublisherSettings.updateMany({ 'accounts.accountId': accountId }, { $pull: { accounts: { accountId } } }),
  ]);
}

export async function deletePublisherOfWorkspaces(ids: Id[]): Promise<void> {
  if (!ids.length) return;
  await Promise.all([
    PublisherDraft.deleteMany({ workspaceId: { $in: ids } }), PublisherLog.deleteMany({ workspaceId: { $in: ids } }), PublisherSettings.deleteMany({ workspaceId: { $in: ids } }),
  ]);
}

export async function forgetPublisherOf(userId: Id): Promise<void> {
  await Promise.all([
    PublisherDraft.deleteMany({ $or: [{ userId }, { decidedBy: userId, status: { $in: ['pending', 'approved'] } }] }),
    PublisherLog.deleteMany({ userId }),
    PublisherSettings.updateMany({ userId }, { $unset: { userId: 1 } }),
    PublisherSettings.updateMany({ 'accounts.setBy': userId }, { $set: { 'accounts.$[a].mode': 'drafts' }, $unset: { 'accounts.$[a].setBy': 1 } }, { arrayFilters: [{ 'a.setBy': userId }] }),
  ]);
}
