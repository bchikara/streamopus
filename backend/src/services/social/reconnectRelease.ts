import mongoose from 'mongoose';
import { SocialAccount } from '../../models/SocialAccount';
import { SocialPost } from '../../models/SocialPost';
import { enqueuePost } from '../../queues/socialPublishQueue';
import { logger } from '../../utils/logger';
import { startDelayMs } from './adapters';
import { platforms } from './platformRegistry';

/**
 * Reconnecting an account sends its held posts on their way (Buffer's
 * "reconnect and your queue picks up where it left off"). The account row
 * is the same one (accounts.ts upserts on workspace + platform + platform
 * id), so every post still points at it. A post whose time has passed goes
 * now; one still in the future waits for its own time. Each post is taken
 * by a conditional write, so two reconnects never queue it twice. A
 * Publisher post still passes Pause all and the approver checks at send time
 * (runPost gate), so approve-first stays approve-first.
 */

type Id = mongoose.Types.ObjectId;
const ACTIVE = ['scheduled', 'waiting', 'uploading', 'processing'];

export async function releaseHeldPosts(workspaceId?: unknown): Promise<number> {
  const accounts = await SocialAccount.find({ status: 'connected', ...(workspaceId ? { workspaceId } : {}) }).select('_id').lean<Array<{ _id: Id }>>();
  if (!accounts.length) return 0;
  // Only posts still on their way: a held post the person cancelled stays cancelled (security review 2026-12-06).
  const held = await SocialPost.find({ hold: 'reconnect', status: { $in: ACTIVE }, accountId: { $in: accounts.map((a) => a._id) } });
  let released = 0;
  for (const post of held) {
    const processing = post.status === 'processing';
    const future = post.scheduledAt && post.scheduledAt.getTime() > Date.now();
    const status = processing ? 'processing' : future ? 'scheduled' : 'waiting';
    const taken = await SocialPost.findOneAndUpdate(
      { _id: post._id, hold: 'reconnect', status: { $in: ACTIVE } },
      { $set: { status, ...(processing ? {} : { attempts: 0 }) }, $unset: { hold: 1, error: 1, failure: 1, nextTryAt: 1 } },
      { new: true },
    );
    if (!taken) continue;
    const delay = processing ? 0 : startDelayMs(taken, platforms.get(taken.platform));
    await enqueuePost(String(taken._id), delay).catch((e: Error) => logger.warn('Held post not queued again', { postId: String(taken._id), error: e.message }));
    released++;
  }
  if (released) logger.info('Held posts released after reconnect', { released });
  return released;
}
