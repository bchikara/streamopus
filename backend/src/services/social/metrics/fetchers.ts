import { facebookFetcher } from './facebookMetrics';
import { instagramFetcher } from './instagramMetrics';
import { linkedinFetcher } from './linkedinMetrics';
import { tiktokFetcher } from './tiktokMetrics';
import { xFetcher } from './xMetrics';
import { youtubeFetcher } from './youtubeMetrics';
import type { AnalyticsPlatform, MetricsFetcher } from './types';

/**
 * The results reader per platform, each behind the same MetricsFetcher
 * shape. A platform's numbers are never added to another's.
 */
export const FETCHERS: Record<AnalyticsPlatform, MetricsFetcher> = {
  youtube: youtubeFetcher,
  tiktok: tiktokFetcher,
  instagram: instagramFetcher,
  facebook: facebookFetcher,
  linkedin: linkedinFetcher,
  x: xFetcher,
};
