import mongoose from 'mongoose';
import { PostingSchedule } from '../../models/PostingSchedule';
import { SocialPost } from '../../models/SocialPost';
import { PublisherDraft } from '../../models/PublisherDraft';
import { LOOK_AHEAD_DAYS, type Slot } from '../social/slots';
import { placeTime, type Placed, type Quiet } from './rules';

/**
 * Where a Publisher post goes in time, from the database: the workspace's
 * posting times and zone, the times its waiting posts and open drafts hold,
 * and what this account already posts (for its daily and weekly cap).
 */

type Id = mongoose.Types.ObjectId;

const WAITING = ['scheduled', 'waiting'];
const COUNTED = ['scheduled', 'waiting', 'uploading', 'processing', 'published', 'inbox'];
const OPEN_DRAFT = ['pending', 'approved'];

export interface PlaceFor { workspaceId: Id; accountId: Id; dailyCap: number; weeklyCap: number; quiet: Quiet; excludeDraft?: Id; excludePost?: Id; now?: number }

export async function placeFor(o: PlaceFor): Promise<Placed & { timeZone: string | null }> {
  const now = o.now ?? Date.now();
  const schedule = await PostingSchedule.findOne({ workspaceId: o.workspaceId }).lean<{ timeZone: string; slots: Slot[] }>();
  if (!schedule || !schedule.slots.length) return { at: null, why: 'No posting times are set, so it waits for you to pick a time.', timeZone: null };
  const ahead = new Date(now + (LOOK_AHEAD_DAYS + 1) * 86_400_000);
  const since = new Date(now - 8 * 86_400_000);
  const notThis = o.excludeDraft ? { _id: { $ne: o.excludeDraft } } : {};
  const notPost = o.excludePost ? { _id: { $ne: o.excludePost } } : {};
  const [wsPosts, wsDrafts, accPosts, accDrafts] = await Promise.all([
    SocialPost.find({ workspaceId: o.workspaceId, status: { $in: WAITING }, ...notPost, scheduledAt: { $gte: new Date(now - 60_000), $lte: ahead } }).select('scheduledAt').lean<Array<{ scheduledAt?: Date | null }>>(),
    PublisherDraft.find({ workspaceId: o.workspaceId, status: { $in: OPEN_DRAFT }, proposedAt: { $gte: new Date(now - 60_000) }, ...notThis }).select('proposedAt').lean<Array<{ proposedAt?: Date | null }>>(),
    SocialPost.find({ accountId: o.accountId, status: { $in: COUNTED }, ...notPost, $or: [{ scheduledAt: { $gte: since, $lte: ahead } }, { scheduledAt: null, createdAt: { $gte: since } }] })
      .select('scheduledAt createdAt').lean<Array<{ scheduledAt?: Date | null; createdAt: Date }>>(),
    PublisherDraft.find({ accountId: o.accountId, status: { $in: OPEN_DRAFT }, proposedAt: { $gte: since }, ...notThis }).select('proposedAt').lean<Array<{ proposedAt?: Date | null }>>(),
  ]);
  const times = (rows: Array<{ proposedAt?: Date | null }>): number[] => rows.flatMap((r) => (r.proposedAt ? [r.proposedAt.getTime()] : []));
  const placed = placeTime({
    slots: schedule.slots, timeZone: schedule.timeZone, now, quiet: o.quiet,
    taken: [...wsPosts.flatMap((r) => (r.scheduledAt ? [r.scheduledAt.getTime()] : [])), ...times(wsDrafts)],
    accountTimes: [...accPosts.map((r) => (r.scheduledAt ?? r.createdAt).getTime()), ...times(accDrafts)],
    dailyCap: o.dailyCap, weeklyCap: o.weeklyCap,
  });
  return { ...placed, timeZone: schedule.timeZone };
}
