import mongoose from 'mongoose';
import { PublisherSettings } from '../../models/PublisherSettings';
import { SocialPost } from '../../models/SocialPost';
import { enqueuePost } from '../../queues/socialPublishQueue';
import { currentWorkspace } from '../workspaceAccess';
import { can } from '../../utils/workspaceRoles';
import { logDecision } from './log';
import { placeFor } from './placement';
import { accountSettings, loadSettings, PublisherError, publisherView, type PublisherView } from './settings';
import { formatWhen } from './when';

/**
 * Pause all: nothing is drafted or approved by autopilot, and no Publisher
 * post starts sending (each is held at send time, sendGuard.ts). Resume
 * gives every held post a fresh time by the same rules (caps, quiet hours),
 * so a long pause never ends in a burst of posts at once.
 */

type Id = mongoose.Types.ObjectId;

/** POST /api/social/publisher/pause {paused}. */
export async function setPaused(userId: string, paused: unknown): Promise<PublisherView> {
  const { ws, role } = await currentWorkspace(userId);
  if (!can(role, 'edit')) throw new PublisherError(403, 'Viewers cannot pause the Publisher. Ask an admin for Editor access.');
  if (typeof paused !== 'boolean') throw new PublisherError(400, 'Say paused or not.');
  const wsId = ws._id as Id;
  await PublisherSettings.updateOne({ workspaceId: wsId }, { $set: { paused, userId: new mongoose.Types.ObjectId(userId), ...(paused ? { pausedAt: new Date() } : {}) } }, { upsert: true, setDefaultsOnInsert: true });
  if (paused) {
    await logDecision({ workspaceId: wsId, kind: 'pause', userId, message: 'Paused all: nothing is drafted and no Publisher post goes out until resumed.' });
  } else {
    const moved = await releaseHeld(wsId);
    await logDecision({ workspaceId: wsId, kind: 'resume', userId, message: `Resumed.${moved ? ` ${moved} held post${moved === 1 ? '' : 's'} got new times.` : ''}` });
  }
  return publisherView(userId);
}

/** Held Publisher posts of a workspace go back into the queue at their next allowed time. */
export async function releaseHeld(workspaceId: Id): Promise<number> {
  const s = await loadSettings(workspaceId);
  const held = await SocialPost.find({ workspaceId, 'publisher.held': true, status: 'waiting' }).sort({ scheduledAt: 1 });
  let moved = 0;
  for (const p of held) {
    const cfg = accountSettings(s, p.accountId);
    // The post itself is not counted against its own account's cap while it is moved.
    const placed = await placeFor({ workspaceId, accountId: p.accountId, dailyCap: cfg.dailyCap, weeklyCap: cfg.weeklyCap, quiet: s.quietHours, excludePost: p._id as Id });
    if (placed.at === null) {
      await SocialPost.updateOne({ _id: p._id }, { $set: { error: `No free posting time after resuming: ${placed.why} Pick a time with Edit.` } });
      await logDecision({ workspaceId, kind: 'hold', accountId: p.accountId, draftId: p.publisher?.draftId, message: `${p.accountName}: a held post stays held. ${placed.why}` });
      continue;
    }
    const at = new Date(placed.at);
    await SocialPost.updateOne({ _id: p._id }, { $set: { status: 'scheduled', scheduledAt: at, queued: true }, $unset: { error: 1, 'publisher.held': 1 } });
    await enqueuePost(String(p._id), Math.max(0, at.getTime() - Date.now()));
    await logDecision({ workspaceId, kind: 'queued', accountId: p.accountId, draftId: p.publisher?.draftId, message: `${p.accountName}: held post moved to ${await formatWhen(workspaceId, at)}. ${placed.why}` });
    moved++;
  }
  return moved;
}
