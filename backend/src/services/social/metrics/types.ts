import type { MetricValues } from '../../../models/PostMetrics';
import type { SocialConfig } from '../config';
import type { Http } from '../types';

/**
 * Post results, per platform (services/social/metrics/).
 *
 * Each platform defines its numbers its own way (a YouTube view is not a
 * TikTok view), so nothing here adds one platform's numbers to another's.
 * What a platform gives is stated per metric (METRIC_SUPPORT), and a metric
 * the platform does not give is absent, never zero.
 */

export type MetricKey = keyof MetricValues;
export const METRIC_KEYS: readonly MetricKey[] = ['views', 'impressions', 'reach', 'watchMinutes', 'avgViewSec', 'likes', 'comments', 'shares', 'saves', 'clicks', 'subscribersGained'];

/** Every platform the results screen speaks of, connected through Cue or not yet. */
export type AnalyticsPlatform = 'youtube' | 'tiktok' | 'instagram' | 'facebook' | 'linkedin' | 'x';
export const ANALYTICS_PLATFORMS: readonly AnalyticsPlatform[] = ['youtube', 'tiktok', 'instagram', 'facebook', 'linkedin', 'x'];
export const ANALYTICS_NAME: Record<AnalyticsPlatform, string> = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', x: 'X' };

/**
 * Which metric each platform gives through Cue, and by which permission:
 * 'basic' comes with publishing, 'analytics' needs the analytics purpose
 * (oauth.ts PURPOSE_SCOPES, asked for on its own from Results), absent = the platform's API does not give it.
 */
export type Support = 'basic' | 'analytics';
export const METRIC_SUPPORT: Record<AnalyticsPlatform, Partial<Record<MetricKey, Support>>> = {
  // Data API v3 videos.list statistics (youtube.readonly) + Analytics API v2 per-video report (yt-analytics.readonly).
  youtube: { views: 'basic', likes: 'basic', comments: 'basic', watchMinutes: 'analytics', avgViewSec: 'analytics', shares: 'analytics', subscribersGained: 'analytics' },
  // Display API /v2/video/query (video.list): view, like, comment and share counts; no watch time or followers per video.
  tiktok: { views: 'analytics', likes: 'analytics', comments: 'analytics', shares: 'analytics' },
  // Graph media fields like_count, comments_count (instagram_basic) + Reel insights (instagram_manage_insights).
  instagram: { views: 'analytics', reach: 'analytics', likes: 'basic', comments: 'basic', shares: 'analytics', saves: 'analytics', watchMinutes: 'analytics', avgViewSec: 'analytics' },
  // Video likes/comments summaries (pages_read_engagement) + video_insights (read_insights).
  facebook: { views: 'analytics', reach: 'analytics', likes: 'basic', comments: 'basic', shares: 'analytics', watchMinutes: 'analytics', avgViewSec: 'analytics' },
  // memberCreatorPostAnalytics (r_member_postAnalytics) / organizationalEntityShareStatistics (r_organization_social). No video views.
  linkedin: { impressions: 'analytics', reach: 'analytics', likes: 'analytics', comments: 'analytics', shares: 'analytics', clicks: 'analytics' },
  // GET /2/tweets public_metrics (+ media view_count), non_public_metrics while under 30 days (tweet.read, part of publishing).
  x: { views: 'basic', impressions: 'basic', likes: 'basic', comments: 'basic', shares: 'basic', saves: 'basic', clicks: 'basic' },
};

/** How each platform counts, shown under its numbers. */
export const VIEW_DEFINITION: Record<AnalyticsPlatform, string> = {
  youtube: 'YouTube views, as YouTube counts them (it filters repeat and automated plays).',
  tiktok: 'TikTok plays: TikTok counts a view as soon as the video starts, replays included.',
  instagram: 'Instagram views: each time the Reel starts playing, replays included. Reach is accounts that saw it, added up per post.',
  facebook: 'Facebook views: for a video, plays of 3 seconds or more; for a Reel, each time it starts playing. Reach is people who saw it, added up per post.',
  linkedin: 'LinkedIn gives impressions (times the post was shown) and members reached, not video views. Clicks come only for Company Page posts.',
  x: 'X views here are plays of the video; impressions are times the post was shown. Clicks are read only while a post is under 30 days old.',
};

export type MetricState = 'available' | 'needs-reconnect' | 'not-given';

/** What the account can show for each metric, given what it granted (a platform without a results reader gives none). */
export function availability(platform: string, hasAnalytics: boolean): Record<MetricKey, MetricState> {
  const out = {} as Record<MetricKey, MetricState>;
  const support: Partial<Record<MetricKey, Support>> = (METRIC_SUPPORT as Record<string, Partial<Record<MetricKey, Support>>>)[platform] ?? {};
  for (const k of METRIC_KEYS) {
    const need = support[k];
    out[k] = !need ? 'not-given' : need === 'analytics' && !hasAnalytics ? 'needs-reconnect' : 'available';
  }
  return out;
}

/** One published post as the fetcher needs it. */
export interface FetchTarget {
  postId: string;
  /** The platform's id of the post (YouTube video id, TikTok post id, Instagram media id, Facebook video id, LinkedIn post urn, X post id). */
  videoId: string;
  publishedAt: Date;
  /** LinkedIn: the Company Page urn the post went out as (absent: the member). */
  author?: string;
  /** The totals last read, for a metric the platform stops giving later (X clicks after 30 days). */
  latest?: MetricValues;
}

export interface FetchContext {
  http: Http;
  token: string;
  /** The account granted the analytics purpose. */
  analytics: boolean;
  now: number;
  /** Reports YouTube Data API units spent (the shared daily ledger, quota.ts). */
  spend: (units: number) => Promise<void>;
  /** Reports calls to a separately metered API (YouTube Analytics), for the ledger. */
  call?: (api: string) => Promise<void>;
  /** LinkedIn-Version header (YYYYMM). */
  apiVersion?: string;
}

/** What one fetch gave: totals per video id; ids the platform no longer has are listed in `gone`. */
export interface FetchResult {
  values: Map<string, MetricValues>;
  gone: string[];
  /** Ids not read this time because the platform's rate limit is nearly used: read again at `at`. */
  later?: { ids: string[]; at: Date; message: string };
}

/**
 * One platform's results reader. A platform Cue cannot read has
 * `ready: false` and says so in words; the screen shows that sentence and
 * no numbers.
 */
export interface MetricsFetcher {
  platform: AnalyticsPlatform;
  ready: boolean;
  /** Plain words when not ready. */
  note?: string;
  /** When ready: a calm line about what the platform still needs on this server (a review, a paid plan), else undefined. */
  limits?: (cfg: SocialConfig) => string | undefined;
  /** Every metric needs the analytics purpose: without it nothing is read (TikTok, LinkedIn). */
  needsAnalytics?: boolean;
  /** Why this server cannot read the platform at all yet (an approval not switched on), else undefined. */
  blocked?: (cfg: SocialConfig) => string | undefined;
  /** Data API units a fetch of `n` videos costs at most (0 for platforms without a unit quota). */
  units?: (n: number) => number;
  fetch?: (ctx: FetchContext, targets: FetchTarget[]) => Promise<FetchResult>;
}
