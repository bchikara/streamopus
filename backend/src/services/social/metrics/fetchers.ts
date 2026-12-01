import { tiktokFetcher } from './tiktokMetrics';
import { youtubeFetcher } from './youtubeMetrics';
import type { AnalyticsPlatform, MetricsFetcher } from './types';

/**
 * The results reader per platform. Instagram, Facebook, LinkedIn and X
 * publishing live on other branches: when one merges, its reader goes here
 * (same MetricsFetcher shape) and the screen starts showing its numbers.
 * Until then they say so, and show no numbers.
 */

const notYet = (platform: AnalyticsPlatform, name: string): MetricsFetcher => ({
  platform, ready: false, note: `${name} results are not available in Cue yet.`,
});

export const FETCHERS: Record<AnalyticsPlatform, MetricsFetcher> = {
  youtube: youtubeFetcher,
  tiktok: tiktokFetcher,
  instagram: notYet('instagram', 'Instagram'),
  facebook: notYet('facebook', 'Facebook'),
  linkedin: notYet('linkedin', 'LinkedIn'),
  x: notYet('x', 'X'),
};
