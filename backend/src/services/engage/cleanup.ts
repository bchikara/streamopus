import mongoose from 'mongoose';
import { EngageComment, EngageLog, EngageSettings } from '../../models/EngageComment';
import { SocialAccount } from '../../models/SocialAccount';

/**
 * Deleting commenter data. Comments (third parties' words and handles) and
 * the account's Engager settings (the creator's own past replies) go when
 * the account is disconnected, whoever disconnects it, and with it when the
 * person who connected it deletes their Cue account. The audit log of what
 * was sent stays with the workspace for its 400 days, minus the comment's
 * platform id; on account deletion the connector's accounts' logs go
 * entirely and their name comes off any other log row they approved.
 */

type Id = mongoose.Types.ObjectId;

export async function purgeEngageOfAccount(accountId: Id): Promise<{ comments: number }> {
  const r = await EngageComment.deleteMany({ accountId });
  await EngageSettings.deleteOne({ accountId });
  await EngageLog.updateMany({ accountId }, { $unset: { commentExternalId: 1 } });
  return { comments: r.deletedCount };
}

/** Account deletion: call before the accounts themselves are removed. */
export async function forgetEngagerOf(userId: string): Promise<void> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return;
  const uid = new mongoose.Types.ObjectId(userId);
  const own = (await SocialAccount.find({ userId: uid }).select('_id').lean<Array<{ _id: Id }>>()).map((a) => a._id);
  await EngageLog.deleteMany({ accountId: { $in: own } });
  await EngageComment.deleteMany({ accountId: { $in: own } });
  await EngageSettings.deleteMany({ accountId: { $in: own } });
  await EngageLog.updateMany({ userId: uid }, { $unset: { userId: 1 } });
  await EngageComment.updateMany({ 'reply.userId': uid }, { $unset: { 'reply.userId': 1 } });
}
