import mongoose from 'mongoose';
import { SocialAccount } from '../../models/SocialAccount';
import { SocialPost } from '../../models/SocialPost';
import { PublisherDraft } from '../../models/PublisherDraft';
import { PublisherSettings } from '../../models/PublisherSettings';
import { EngageComment } from '../../models/EngageComment';
import { AlertSourceConnection } from '../../models/AlertSourceConnection';
import { loadWorkspace, workspaceRole } from '../workspaceAccess';

/**
 * What stops working if this account is disconnected (agent-soft-delete):
 * disconnecting is not undoable (the platform forgets Cue's access), so the
 * confirm names the cost first, the way Stripe and GitHub list what a
 * destructive action takes with it. Counts mirror accounts.ts revokeAndRemove.
 */

export interface DisconnectImpact {
  platform: string;
  /** Waiting posts to it that are cancelled. */
  scheduledPosts: number;
  /** Publisher drafts for it waiting for approval, which go. */
  drafts: number;
  /** The Publisher's autopilot posts to it by itself today. */
  autopilot: boolean;
  /** Comments pulled into Publish > Comments, deleted with it. */
  comments: number;
  /** Stream alerts read through it. */
  alerts: boolean;
}

type Id = mongoose.Types.ObjectId;

/** Null when the caller cannot see the account (same 404 as disconnect). */
export async function disconnectImpact(userId: string, accountId: string): Promise<DisconnectImpact | null> {
  if (!mongoose.Types.ObjectId.isValid(accountId)) return null;
  const acc = await SocialAccount.findById(accountId).select('workspaceId platform').lean<{ _id: Id; workspaceId: Id; platform: string } | null>();
  const ws = acc ? await loadWorkspace(acc.workspaceId) : null;
  if (!acc || !ws || !(await workspaceRole(ws, userId))) return null;
  const [scheduledPosts, drafts, settings, comments, alerts] = await Promise.all([
    SocialPost.countDocuments({ accountId: acc._id, status: { $in: ['scheduled', 'waiting'] } }),
    PublisherDraft.countDocuments({ accountId: acc._id, status: 'pending' }),
    PublisherSettings.findOne({ 'accounts.accountId': acc._id }).select('accounts').lean<{ accounts: Array<{ accountId: Id; mode?: string }> } | null>(),
    EngageComment.countDocuments({ accountId: acc._id }),
    AlertSourceConnection.exists({ socialAccountId: acc._id }),
  ]);
  const autopilot = settings?.accounts.some((a) => String(a.accountId) === String(acc._id) && a.mode === 'auto') ?? false;
  return { platform: acc.platform, scheduledPosts, drafts, autopilot, comments, alerts: Boolean(alerts) };
}
