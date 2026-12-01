import type { MetricValues } from '../../../models/PostMetrics';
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
export const METRIC_KEYS: readonly MetricKey[] = ['views', 'watchMinutes', 'avgViewSec', 'likes', 'comments', 'shares', 'subscribersGained'];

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
export const METRIC_SUPPORT: Record<'youtube' | 'tiktok', Partial<Record<MetricKey, Support>>> = {
  // Data API v3 videos.list statistics (youtube.readonly) + Analytics API v2 per-video report (yt-analytics.readonly).
  youtube: { views: 'basic', likes: 'basic', comments: 'basic', watchMinutes: 'analytics', avgViewSec: 'analytics', shares: 'analytics', subscribersGained: 'analytics' },
  // Display API /v2/video/query (video.list): view, like, comment and share counts; no watch time or followers per video.
  tiktok: { views: 'analytics', likes: 'analytics', comments: 'analytics', shares: 'analytics' },
};

/** How each platform counts a view, shown next to its number. */
export const VIEW_DEFINITION: Record<'youtube' | 'tiktok', string> = {
  youtube: 'YouTube views, as YouTube counts them (it filters repeat and automated plays).',
  tiktok: 'TikTok plays: TikTok counts a view as soon as the video starts, replays included.',
};

export type MetricState = 'available' | 'needs-reconnect' | 'not-given';

/** What the account can show for each metric, given what it granted (a platform without a results reader gives none). */
export function availability(platform: string, hasAnalytics: boolean): Record<MetricKey, MetricState> {
  const out = {} as Record<MetricKey, MetricState>;
  const support = platform === 'youtube' || platform === 'tiktok' ? METRIC_SUPPORT[platform] : {};
  for (const k of METRIC_KEYS) {
    const need = support[k];
    out[k] = !need ? 'not-given' : need === 'analytics' && !hasAnalytics ? 'needs-reconnect' : 'available';
  }
  return out;
}

/** One published post as the fetcher needs it. */
export interface FetchTarget {
  postId: string;
  /** The platform's id of the video (YouTube video id, TikTok post id). */
  videoId: string;
  publishedAt: Date;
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
}

/** What one fetch gave: totals per video id; ids the platform no longer has are listed in `gone`. */
export interface FetchResult {
  values: Map<string, MetricValues>;
  gone: string[];
}

/**
 * One platform's results reader. Platforms Cue cannot read yet (their
 * publishing is on other branches) have `ready: false` and say so in words;
 * the screen shows that sentence and no numbers.
 */
export interface MetricsFetcher {
  platform: AnalyticsPlatform;
  ready: boolean;
  /** Plain words when not ready. */
  note?: string;
  /** Data API units a fetch of `n` videos costs at most (0 for platforms without a unit quota). */
  units?: (n: number) => number;
  fetch?: (ctx: FetchContext, targets: FetchTarget[]) => Promise<FetchResult>;
}
