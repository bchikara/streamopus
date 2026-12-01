import { getData } from '@/lib/net/loadError';
import type { SocialPlatform } from './socialApi';

/** Results of published posts (backend services/social/metrics, REST /api/social/insights). */

export type MetricKey = 'views' | 'watchMinutes' | 'avgViewSec' | 'likes' | 'comments' | 'shares' | 'subscribersGained';
export type MetricValues = Partial<Record<MetricKey, number>>;
export type MetricState = 'available' | 'needs-reconnect' | 'not-given';
export type AnalyticsPlatform = SocialPlatform | 'instagram' | 'facebook' | 'linkedin' | 'x';

export interface PlatformInfo {
  platform: AnalyticsPlatform; name: string; ready: boolean; setUp: boolean; connected: number;
  note?: string; viewDefinition?: string; metrics: Record<MetricKey, MetricState>; reconnect: string[];
}

export interface PostSummary {
  id: string; platform: SocialPlatform; title: string; accountName: string; url?: string; publishedAt: string;
  kind: 'export' | 'clip'; sourceName: string; recordingId?: string; clipScore?: number; latest: MetricValues;
  lastReadAt?: string; nextReadAt?: string; note?: string;
}

export interface PlatformTotals { platform: SocialPlatform; posts: number; values: MetricValues; avgViewSec: number | null; partial: number }
export interface TopPost extends PostSummary { gain: MetricValues; partial: boolean; since?: string }

export interface Overview {
  range: { from: string; to: string };
  platforms: PlatformInfo[];
  totals: PlatformTotals[];
  series: Array<{ platform: SocialPlatform; days: Array<{ day: string; views: number | null }> }>;
  top: TopPost[];
  postCount: number;
  lastReadAt: string | null;
}

export interface PostDetail { post: PostSummary; metrics: Record<MetricKey, MetricState>; trend: Array<{ day: string; total: MetricValues; gain: MetricValues }> }
export interface RecordingRollup { posts: PostSummary[]; byPlatform: Array<{ platform: SocialPlatform; posts: number; clips: number; totals: MetricValues }> }
export interface ScoringInsight {
  minClips: number;
  platforms: Array<{ platform: SocialPlatform; n: number; rho: number | null; sentence: string; waiting: number; points: Array<{ postId: string; score: number; views7d: number; title: string }> }>;
}

const body = <T,>(pick: (b: Record<string, unknown>) => boolean) => (b: Record<string, unknown>): T | undefined => (pick(b) ? (b as unknown as T) : undefined);

export const loadOverview = (from: string, to: string): Promise<Overview> =>
  getData(`/api/social/insights?from=${from}&to=${to}`, body<Overview>((b) => Array.isArray(b.totals)));
export const loadPostDetail = (id: string): Promise<PostDetail> =>
  getData(`/api/social/insights/posts/${encodeURIComponent(id)}`, body<PostDetail>((b) => Array.isArray(b.trend)));
export const loadRecordingRollup = (id: string): Promise<RecordingRollup> =>
  getData(`/api/social/insights/recordings/${encodeURIComponent(id)}`, body<RecordingRollup>((b) => Array.isArray(b.byPlatform)));
export const loadScoring = (): Promise<ScoringInsight> =>
  getData('/api/social/insights/scoring', body<ScoringInsight>((b) => Array.isArray(b.platforms)));
