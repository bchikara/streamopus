import type { MetricValues } from '../../../models/PostMetrics';
import { metaCount, metaFetch, metaResultsError, insightValues, type Node } from './metaMetrics';
import type { FetchContext, FetchResult, FetchTarget, MetricsFetcher } from './types';

/**
 * Instagram results over the Graph API (the Page token Cue publishes with).
 * - Media fields like_count and comments_count (instagram_basic, part of
 *   publishing): likes and comments. A hidden like count is absent, not 0.
 * - Media insights (instagram_manage_insights, the 'analytics' purpose):
 *   views, reach, shares, saved, ig_reels_avg_watch_time and
 *   ig_reels_video_view_total_time (both milliseconds). Cue posts every
 *   Instagram video as a Reel (metaRules.ts), so the Reel metrics apply.
 *   `views` replaced `plays` in Graph v22 (OWNER-CONFIRM against the
 *   version in metaGraph.ts).
 * Up to 50 media per call (metaMetrics.ts); a media the account deleted is
 * reported gone. Insights refused for permission keep likes and comments.
 */

export const IG_INSIGHTS = 'views,reach,shares,saved,ig_reels_avg_watch_time,ig_reels_video_view_total_time';
const BASIC = 'like_count,comments_count';

export const igFields = (analytics: boolean): string => (analytics ? `${BASIC},insights.metric(${IG_INSIGHTS})` : BASIC);

export function parseInstagram(node: Node, analytics: boolean): MetricValues {
  const v: MetricValues = {};
  const likes = metaCount(node.like_count); if (likes !== undefined) v.likes = likes;
  const comments = metaCount(node.comments_count); if (comments !== undefined) v.comments = comments;
  if (!analytics) return v;
  const ins = insightValues(node.insights);
  const views = metaCount(ins.get('views')); if (views !== undefined) v.views = views;
  const reach = metaCount(ins.get('reach')); if (reach !== undefined) v.reach = reach;
  const shares = metaCount(ins.get('shares')); if (shares !== undefined) v.shares = shares;
  const saved = metaCount(ins.get('saved')); if (saved !== undefined) v.saves = saved;
  const avgMs = metaCount(ins.get('ig_reels_avg_watch_time')); if (avgMs !== undefined) v.avgViewSec = avgMs / 1000;
  const totalMs = metaCount(ins.get('ig_reels_video_view_total_time')); if (totalMs !== undefined) v.watchMinutes = totalMs / 60_000;
  return v;
}

async function fetchInstagram(ctx: FetchContext, targets: FetchTarget[]): Promise<FetchResult> {
  try {
    return await metaFetch(ctx, targets.map((t) => t.videoId), igFields, parseInstagram, 'Instagram');
  } catch (error) {
    throw metaResultsError(error, 'Instagram');
  }
}

export const instagramFetcher: MetricsFetcher = {
  platform: 'instagram', ready: true, units: () => 0, fetch: fetchInstagram,
  limits: (cfg) => (cfg.instagram.audited ? undefined : 'Views, reach, shares, saves and watch time need Meta to approve Cue (App Review) for instagram_manage_insights; until then only people on Cue’s Meta app can allow them.'),
};
