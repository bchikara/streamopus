import mongoose from 'mongoose';
import { SocialPost } from '../../models/SocialPost';
import { EngageComment } from '../../models/EngageComment';
import { PublisherDraft } from '../../models/PublisherDraft';
import { rejectDraft } from '../publisher/drafts';
import { logDecision } from '../publisher/log';
import { postFor, removePost } from '../social/posts';
import { accountForPublish, fetchHttp, tokenDepsFor } from '../social/accounts';
import { platforms } from '../social/platformRegistry';
import { commentFor } from '../engage/inbox';
import { currentWorkspace } from '../workspaceAccess';
import { isSocialError, type Http } from '../social/types';
import { logger } from '../../utils/logger';
import { platformName, type UndoAction } from './entries';

/**
 * Undo from the AI activity log (list.ts offers it; this checks again):
 * - reject: the Publisher draft is rejected (publisher/drafts.ts, editors+);
 * - unschedule: a Publisher post still waiting is cancelled (social/posts.ts);
 * - delete: a published Publisher post is deleted on the platform through its
 *   adapter's `remove` (social/platformRemove.ts), by someone who may publish
 *   with that account; the row stays, marked removed, so the log keeps it;
 * - dismiss: an Engager reply draft not yet sent is cleared.
 * Every target must belong to the caller's current workspace, and only AI
 * work is reachable here: a post a person made in the composer is not.
 */

type Id = mongoose.Types.ObjectId;
export type UndoOutcome = { ok: true; message: string } | { ok: false; status: number; code?: string; message: string };

const isAction = (v: unknown): v is UndoAction => v === 'reject' || v === 'unschedule' || v === 'delete' || v === 'dismiss';
const statusOf = (e: unknown): number | null => {
  const s = (e as { status?: unknown }).status;
  return typeof s === 'number' && s >= 400 && s < 500 ? s : null;
};

/** A Publisher post of the caller's current workspace (editors and up), or null. */
async function publisherPost(userId: string, id: string) {
  const post = await postFor(userId, id, true);
  const { ws } = await currentWorkspace(userId);
  return post.publisher && String(post.workspaceId) === String(ws._id) ? post : null;
}

async function unpublish(userId: string, id: string, http: Http): Promise<UndoOutcome> {
  const post = await publisherPost(userId, id);
  if (!post) return { ok: false, status: 404, message: 'That post was not found.' };
  if (post.status !== 'published' || post.removedAt) return { ok: false, status: 409, message: 'Only a published post can be deleted.' };
  const adapter = platforms.get(post.platform);
  if (!adapter?.remove) return { ok: false, status: 409, code: 'not-supported', message: `${platformName(post.platform)} does not let apps delete posts. Delete it on ${platformName(post.platform)}.` };
  const acc = await accountForPublish(userId, String(post.accountId));
  if (!acc || String(acc.workspaceId) !== String(post.workspaceId)) return { ok: false, status: 403, message: 'Only someone who may publish with this account can delete its posts.' };
  try {
    await adapter.remove(post, acc, { http, tokens: tokenDepsFor(acc, http) });
  } catch (e) {
    const message = isSocialError(e) ? e.message : `${platformName(post.platform)} did not answer. Try again in a minute.`;
    logger.warn('Delete on the platform failed', { postId: id, platform: post.platform, error: (e as Error).message });
    return { ok: false, status: 502, code: 'platform-refused', message };
  }
  // The row and its results so far stay (the log and the Clipper's learning keep them); results stop being read (metrics/sweep.ts).
  await SocialPost.updateOne({ _id: post._id }, { $set: { removedAt: new Date(), removedBy: new mongoose.Types.ObjectId(userId) } });
  if (post.publisher?.draftId) {
    const d = await PublisherDraft.findById(post.publisher.draftId).select('clipTitle accountName clipId accountId').lean<{ clipTitle: string; accountName: string; clipId: Id; accountId: Id } | null>();
    if (d) await logDecision({ workspaceId: post.workspaceId, kind: 'edit', userId, draftId: post.publisher.draftId, clipId: d.clipId, accountId: d.accountId, message: `Deleted "${d.clipTitle}" from ${d.accountName} on ${platformName(post.platform)}.` });
  }
  return { ok: true, message: `Deleted from ${platformName(post.platform)}.` };
}

async function unschedule(userId: string, id: string): Promise<UndoOutcome> {
  const post = await publisherPost(userId, id);
  if (!post) return { ok: false, status: 404, message: 'That post was not found.' };
  if (!['scheduled', 'waiting'].includes(post.status)) return { ok: false, status: 409, message: 'It already started going out. Delete it once it is published.' };
  await removePost(userId, id);
  return { ok: true, message: 'Unscheduled. It will not go out.' };
}

async function dismiss(userId: string, id: string): Promise<UndoOutcome> {
  const c = await commentFor(userId, id);
  const done = await EngageComment.updateOne({ _id: c._id, status: 'new', sendKey: { $exists: false } }, { $unset: { draft: '' } });
  if (!done.modifiedCount) return { ok: false, status: 409, message: 'That reply is already on its way or sent.' };
  return { ok: true, message: 'Reply dismissed. The comment stays in Comments.' };
}

async function reject(userId: string, id: string): Promise<UndoOutcome> {
  const { ws } = await currentWorkspace(userId);
  const d = mongoose.Types.ObjectId.isValid(id) ? await PublisherDraft.findOne({ _id: id, workspaceId: ws._id }).select('_id').lean() : null;
  if (!d) return { ok: false, status: 404, message: 'That draft was not found.' };
  await rejectDraft(userId, id);
  return { ok: true, message: 'Draft rejected. It will not be drafted again for this account.' };
}

/** POST /api/ai-activity/undo {action, target}. */
export async function undoAiAction(userId: string, body: unknown, http: Http = fetchHttp): Promise<UndoOutcome> {
  const b = (body && typeof body === 'object' ? body : {}) as { action?: unknown; target?: unknown };
  if (!isAction(b.action) || typeof b.target !== 'string' || !mongoose.Types.ObjectId.isValid(b.target)) return { ok: false, status: 400, message: 'Say what to undo.' };
  try {
    const out = b.action === 'delete' ? await unpublish(userId, b.target, http)
      : b.action === 'unschedule' ? await unschedule(userId, b.target)
        : b.action === 'dismiss' ? await dismiss(userId, b.target)
          : await reject(userId, b.target);
    if (out.ok) logger.info('AI action undone', { userId, action: b.action, target: b.target });
    return out;
  } catch (e) {
    const status = statusOf(e);
    if (status) return { ok: false, status, message: (e as Error).message };
    throw e;
  }
}
