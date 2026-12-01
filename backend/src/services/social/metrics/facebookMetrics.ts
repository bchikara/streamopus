import type { MetricValues } from '../../../models/PostMetrics';
import { asRecord } from '../types';
import { metaCount, metaFetch, metaResultsError, insightValues, summaryCount, type Node } from './metaMetrics';
import type { FetchContext, FetchResult, FetchTarget, MetricsFetcher } from './types';

/**
 * Facebook Page results over the Graph API (the Page token), by video id.
 * - likes and comments summaries on the video (pages_read_engagement, part
 *   of publishing).
 * - video_insights (read_insights, the 'analytics' purpose), read without a
 *   metric list so a feed video and a Reel each answer with what they have:
 *   feed video total_video_views (3-second views), total_video_impressions_unique,
 *   total_video_avg_time_watched / total_video_view_total_time (ms),
 *   total_video_stories_by_action_type.share; Reel fb_reels_total_plays,
 *   post_impressions_unique, post_video_avg_time_watched / post_video_view_time (ms).
 *   OWNER-CONFIRM: the metric names against a real Page before launch.
 * A metric Facebook does not return for that video stays absent.
 */

const BASIC = 'likes.summary(true).limit(0),comments.summary(true).limit(0)';

export const fbFields = (analytics: boolean): string => (analytics ? `${BASIC},video_insights{name,period,values}` : BASIC);

const first = (ins: Map<string, unknown>, names: string[]): number | undefined => {
  for (const n of names) {
    const v = metaCount(ins.get(n));
    if (v !== undefined) return v;
  }
  return undefined;
};

export function parseFacebook(node: Node, analytics: boolean): MetricValues {
  const v: MetricValues = {};
  const likes = summaryCount(node.likes); if (likes !== undefined) v.likes = likes;
  const comments = summaryCount(node.comments); if (comments !== undefined) v.comments = comments;
  if (!analytics) return v;
  const ins = insightValues(node.video_insights);
  const views = first(ins, ['fb_reels_total_plays', 'total_video_views']); if (views !== undefined) v.views = views;
  const reach = first(ins, ['post_impressions_unique', 'total_video_impressions_unique']); if (reach !== undefined) v.reach = reach;
  const avgMs = first(ins, ['post_video_avg_time_watched', 'total_video_avg_time_watched']); if (avgMs !== undefined) v.avgViewSec = avgMs / 1000;
  const totalMs = first(ins, ['post_video_view_time', 'total_video_view_total_time']); if (totalMs !== undefined) v.watchMinutes = totalMs / 60_000;
  const shares = metaCount(asRecord(ins.get('total_video_stories_by_action_type')).share); if (shares !== undefined) v.shares = shares;
  return v;
}

async function fetchFacebook(ctx: FetchContext, targets: FetchTarget[]): Promise<FetchResult> {
  try {
    return await metaFetch(ctx, targets.map((t) => t.videoId), fbFields, parseFacebook, 'Facebook');
  } catch (error) {
    throw metaResultsError(error, 'Facebook');
  }
}

export const facebookFetcher: MetricsFetcher = {
  platform: 'facebook', ready: true, units: () => 0, fetch: fetchFacebook,
  limits: (cfg) => (cfg.facebook.audited ? undefined : 'Views, reach, shares and watch time need Meta to approve Cue (App Review) for read_insights; until then only people on Cue’s Meta app can allow them.'),
};
