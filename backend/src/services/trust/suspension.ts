import mongoose from 'mongoose';
import User from '../../models/User';
import RefreshToken from '../../models/RefreshToken';
import { SocialPost } from '../../models/SocialPost';
import { StreamRun } from '../../models/Usage';
import { bumpTokenVersion, forgetTokenVersion } from '../tokenVersion';
import { forgetSuspension } from './holds';
import { isStaff } from '../support/supportStaff';
import { mailSuspended, mailUnsuspended } from './notify';
import { endOnAir } from '../showEnd';
import { socketRef } from '../socketRef';
import { enqueuePost } from '../../queues/socialPublishQueue';
import { startDelayMs } from '../social/adapters';
import { platforms } from '../social/platformRegistry';
import { logger } from '../../utils/logger';
import { closeLinksWhere } from '../review/commentPush';

/**
 * Suspending an account (staff, or the repeat-infringer rule): it is signed
 * out everywhere and cannot sign in (services/tokenVersion.ts refuses its
 * tokens, the sign-in routes answer 403), its public pages, review links and
 * podcast feeds answer 410 (holds.ts), its API keys answer 403
 * (middleware/apiKeyAuth.ts), its scheduled posts are held (`hold:
 * 'suspended'`, runPost also checks at send time) and anything it is
 * streaming is stopped. Nothing is deleted. Unsuspending lifts all of it and
 * sends the held posts on their way (a post whose time passed goes now, the
 * reconnect pattern of social/reconnectRelease.ts). The caller writes the
 * audit line first.
 */

export type SuspendReason = 'report' | 'repeat-infringer' | 'other';
export const isSuspendReason = (v: unknown): v is SuspendReason => v === 'report' || v === 'repeat-infringer' || v === 'other';

type Id = mongoose.Types.ObjectId;
const ACTIVE_POST = ['scheduled', 'waiting'];

/** Stops what the account has on air, without waiting on LiveKit for the answer. */
async function stopStreams(userId: Id): Promise<number> {
  const runs = await StreamRun.find({ userId, endedAt: { $exists: false } }).select('sessionId').lean<Array<{ sessionId: string }>>();
  for (const run of runs) {
    try { await endOnAir(socketRef(), run.sessionId); } catch (error) { logger.warn('Stream not stopped on suspend', { sessionId: run.sessionId, error: (error as Error).message }); }
  }
  return runs.length;
}

export interface SuspendResult { changed: boolean; postsHeld: number; streamsStopped: number; refused?: 'staff' | 'self' }

/**
 * False `changed` when the account was already suspended (nothing sent twice).
 * A staff account, or the acting staff member, is never suspended here, by any
 * caller (console, report action, repeat-infringer rule): `refused` says why,
 * and the case goes to a person (security review 2026-12-10).
 */
export async function suspendAccount(userId: string, reason: SuspendReason, by: string | null): Promise<SuspendResult> {
  if (by && String(by) === String(userId)) return { changed: false, postsHeld: 0, streamsStopped: 0, refused: 'self' };
  if (isStaff(String(userId))) return { changed: false, postsHeld: 0, streamsStopped: 0, refused: 'staff' };
  const id = new mongoose.Types.ObjectId(userId);
  const done = await User.updateOne(
    { _id: id, 'suspension.at': { $not: { $type: 'date' } } },
    { $set: { suspension: { at: new Date(), reason, by: by ? new mongoose.Types.ObjectId(by) : null } } },
  );
  if (!done.modifiedCount) return { changed: false, postsHeld: 0, streamsStopped: 0 };
  forgetSuspension(userId);
  await bumpTokenVersion(userId);
  await RefreshToken.deleteMany({ userId: id });
  const held = await SocialPost.updateMany(
    { userId: id, status: { $in: ACTIVE_POST }, hold: { $exists: false } },
    { $set: { hold: 'suspended', error: 'Paused while the account is suspended.' } },
  );
  const streamsStopped = await stopStreams(id);
  // Open review pages of this owner's links stop at once (their REST reads already answer 410).
  await closeLinksWhere({ ownerId: id });
  void mailSuspended(id, reason);
  logger.info('Account suspended', { userId, reason, postsHeld: held.modifiedCount, streamsStopped });
  return { changed: true, postsHeld: held.modifiedCount, streamsStopped };
}

/** Held posts go back on their way: a future one waits for its time, a past one goes now. */
async function releasePosts(userId: Id): Promise<number> {
  const held = await SocialPost.find({ userId, hold: 'suspended', status: { $in: ['scheduled', 'waiting', 'uploading'] } });
  let released = 0;
  for (const post of held) {
    const future = post.scheduledAt && post.scheduledAt.getTime() > Date.now();
    const taken = await SocialPost.findOneAndUpdate(
      { _id: post._id, hold: 'suspended' },
      { $set: { status: future ? 'scheduled' : 'waiting' }, $unset: { hold: 1, error: 1 } },
      { new: true },
    );
    if (!taken) continue;
    await enqueuePost(String(taken._id), startDelayMs(taken, platforms.get(taken.platform))).catch((e: Error) => logger.warn('Held post not queued again', { postId: String(taken._id), error: e.message }));
    released++;
  }
  return released;
}

export async function unsuspendAccount(userId: string): Promise<{ changed: boolean; postsReleased: number }> {
  const id = new mongoose.Types.ObjectId(userId);
  const done = await User.updateOne({ _id: id, 'suspension.at': { $type: 'date' } }, { $unset: { suspension: 1 } });
  if (!done.modifiedCount) return { changed: false, postsReleased: 0 };
  forgetSuspension(userId);
  forgetTokenVersion(userId);
  const postsReleased = await releasePosts(id);
  void mailUnsuspended(id);
  logger.info('Account unsuspended', { userId, postsReleased });
  return { changed: true, postsReleased };
}
