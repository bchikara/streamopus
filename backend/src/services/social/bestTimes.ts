import { SocialPost } from '../../models/SocialPost';
import { PostingSchedule } from '../../models/PostingSchedule';
import { currentWorkspace } from '../workspaceAccess';
import { isTimeZone } from './zonedTime';
import { BEST_TIME_PLATFORMS, MIN_POSTS, bestForPlatform, nextOccurrence, type PlatformBest, type PostSample } from '../../utils/bestTimeRules';

/**
 * GET /api/social/best-times: best posting times per platform for the caller's current
 * workspace (social-best-time; rules in utils/bestTimeRules.ts). Reads only the
 * workspace's own published posts of the last 180 days and the latest results the
 * metrics sweep stored on them; nothing is fetched from a platform here.
 */

const WINDOW_MS = 180 * 24 * 3_600_000;

export interface BestTimesView {
  timeZone: string;
  minPosts: number;
  platforms: Array<PlatformBest & { next: string | null }>;
}

export async function bestTimesFor(userId: string, askedZone?: unknown, now = Date.now()): Promise<BestTimesView> {
  const { ws } = await currentWorkspace(userId);
  const schedule = await PostingSchedule.findOne({ workspaceId: ws._id }).select('timeZone').lean<{ timeZone?: string }>();
  const timeZone = schedule?.timeZone && isTimeZone(schedule.timeZone) ? schedule.timeZone : isTimeZone(askedZone) ? askedZone : 'UTC';
  const rows = await SocialPost.find({ workspaceId: ws._id, status: 'published', publishedAt: { $gte: new Date(now - WINDOW_MS) } })
    .select('platform publishedAt metrics.latest').limit(2000).lean<Array<{ platform: string; publishedAt: Date; metrics?: { latest?: Record<string, number> } }>>();
  const samples: PostSample[] = rows.map((r) => ({ platform: r.platform, publishedAt: new Date(r.publishedAt), latest: r.metrics?.latest ?? null }));
  const platforms = BEST_TIME_PLATFORMS.map((p) => {
    const best = bestForPlatform(p, samples, timeZone);
    const next = nextOccurrence(best.slots, timeZone, now);
    return { ...best, next: next === null ? null : new Date(next).toISOString() };
  });
  return { timeZone, minPosts: MIN_POSTS, platforms };
}
