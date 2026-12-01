import mongoose from 'mongoose';
import { SocialPost, type ISocialPost } from '../../../models/SocialPost';
import { SocialAccount } from '../../../models/SocialAccount';
import { PostMetricSnapshot, type MetricValues } from '../../../models/PostMetrics';
import { isSetUp, socialConfig } from '../config';
import { grants } from '../oauth';
import { postView } from '../posts';
import type { SocialPlatform } from '../types';
import { FETCHERS } from './fetchers';
import { ANALYTICS_NAME, ANALYTICS_PLATFORMS, METRIC_KEYS, VIEW_DEFINITION, availability, type AnalyticsPlatform, type MetricKey, type MetricState } from './types';
import { utcDay, type Snap } from './snapshotMath';

/**
 * Loading for the results screen: a workspace's published posts with their
 * readings, and what each platform can show given the accounts connected.
 */

type Id = mongoose.Types.ObjectId;
export const MAX_POSTS = 1000;

export interface PostSummary {
  id: string;
  platform: SocialPlatform;
  title: string;
  accountName: string;
  url?: string;
  publishedAt: string;
  kind: 'export' | 'clip';
  sourceName: string;
  recordingId?: string;
  clipScore?: number;
  latest: MetricValues;
  lastReadAt?: string;
  nextReadAt?: string;
  /** Plain words: why results are not being read. */
  note?: string;
}

export function summary(p: ISocialPost, userId: string): PostSummary {
  return {
    id: String(p._id), platform: p.platform, title: postView(p, userId).title, accountName: p.accountName, url: p.url,
    publishedAt: (p.publishedAt ?? p.createdAt).toISOString(), kind: p.source.kind, sourceName: p.source.name,
    recordingId: p.recordingId ? String(p.recordingId) : undefined, clipScore: p.clipScore, latest: p.metrics?.latest ?? {},
    lastReadAt: p.metrics?.lastAt?.toISOString(), nextReadAt: p.metrics?.nextAt?.toISOString(), note: p.metrics?.error,
  };
}

export interface Loaded { posts: ISocialPost[]; snaps: Map<string, Snap[]> }

/** Published posts matching `filter` in a workspace, and their readings up to `to` (a UTC day). */
export async function loadPosts(workspaceId: Id, filter: Record<string, unknown> = {}, to?: string): Promise<Loaded> {
  const posts = await SocialPost.find({ workspaceId, status: 'published', ...filter }).sort({ publishedAt: -1 }).limit(MAX_POSTS);
  const ids = posts.map((p) => p._id);
  const rows = ids.length
    ? await PostMetricSnapshot.find({ postId: { $in: ids }, ...(to ? { day: { $lte: to } } : {}) }).select('postId day values').lean<Array<{ postId: Id; day: string; values: MetricValues }>>()
    : [];
  const snaps = new Map<string, Snap[]>();
  for (const r of rows) {
    const k = String(r.postId);
    snaps.set(k, [...(snaps.get(k) ?? []), { day: r.day, values: r.values ?? {} }]);
  }
  return { posts, snaps };
}

export const publishedDay = (p: ISocialPost): string => utcDay((p.publishedAt ?? p.createdAt).getTime());

export interface PlatformInfo {
  platform: AnalyticsPlatform;
  name: string;
  /** Cue can read this platform's results (its publishing is in this build). */
  ready: boolean;
  setUp: boolean;
  connected: number;
  note?: string;
  viewDefinition?: string;
  metrics: Record<MetricKey, MetricState>;
  /** Accounts that must reconnect to show every metric this platform gives. */
  reconnect: string[];
}

const noneAvailable = (): Record<MetricKey, MetricState> => Object.fromEntries(METRIC_KEYS.map((k) => [k, 'not-given'])) as Record<MetricKey, MetricState>;

/** Per platform: whether it can be read, how many accounts, and what each metric can show. */
export async function platformInfo(workspaceId: Id): Promise<PlatformInfo[]> {
  const cfg = socialConfig();
  const accounts = await SocialAccount.find({ workspaceId }).select('platform name scopes').lean<Array<{ platform: SocialPlatform; name: string; scopes?: string[] }>>();
  return ANALYTICS_PLATFORMS.map((platform) => {
    const f = FETCHERS[platform];
    const name = ANALYTICS_NAME[platform];
    if (!f.ready || !f.fetch) {
      return { platform, name, ready: false, setUp: false, connected: 0, note: f.note, metrics: noneAvailable(), reconnect: [] };
    }
    const mine = accounts.filter((a) => a.platform === platform);
    const lacking = mine.filter((a) => !grants(platform, a.scopes ?? [], 'analytics'));
    // An approval not switched on on this server: said once, and no "Allow results" (the connect would be refused).
    const blocked = f.blocked?.(cfg);
    return {
      platform, name, ready: true, setUp: isSetUp(cfg, platform), connected: mine.length, viewDefinition: VIEW_DEFINITION[platform],
      note: blocked ?? f.limits?.(cfg),
      metrics: availability(platform, mine.length > 0 && lacking.length < mine.length), reconnect: blocked ? [] : lacking.map((a) => a.name),
    };
  });
}
