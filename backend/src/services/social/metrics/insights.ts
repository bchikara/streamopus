import mongoose from 'mongoose';
import type { MetricValues } from '../../../models/PostMetrics';
import type { ISocialPost } from '../../../models/SocialPost';
import { currentWorkspace } from '../../workspaceAccess';
import { postFor } from '../posts';
import type { SocialPlatform } from '../types';
import { loadPosts, platformInfo, publishedDay, summary, type PlatformInfo, type PostSummary } from './insightsData';
import { outcomesForScoring } from './outcomes';
import {
  addDays, dailyGains, dayList, MIN_CLIPS_FOR_VERDICT, rangeGain, spearman, sumValues, utcDay, verdict, weightedAvgViewSec, type Snap,
} from './snapshotMath';
import { ANALYTICS_PLATFORMS, availability } from './types';
import { grants } from '../oauth';
import { SocialAccount } from '../../../models/SocialAccount';

/**
 * The results screen's answers (REST /api/social/insights). Numbers are
 * always per platform: a range overview, daily views, top posts, one post's
 * trend, one recording's rollup, and the moment score against what clips
 * actually did.
 */

type Id = mongoose.Types.ObjectId;
const PLATFORMS: SocialPlatform[] = [...ANALYTICS_PLATFORMS];
const MAX_RANGE_DAYS = 365;

export class InsightError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** A valid range from the query, else the last 28 days up to today. */
export function parseRange(q: { from?: unknown; to?: unknown }, now = Date.now()): { from: string; to: string } {
  const ok = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
  const to = ok(q.to) ? q.to : utcDay(now);
  let from = ok(q.from) ? q.from : addDays(to, -27);
  if (from > to) throw new InsightError(400, 'The start of the range is after its end.');
  if (dayList(from, to).length > MAX_RANGE_DAYS) from = addDays(to, -(MAX_RANGE_DAYS - 1));
  return { from, to };
}

export interface PlatformTotals {
  platform: SocialPlatform;
  posts: number;
  /** Gains in the range, only metrics the platform gives. */
  values: MetricValues;
  /** Views-weighted average view duration over the posts with views in the range (seconds). */
  avgViewSec: number | null;
  /** Posts whose counting started inside the range (no earlier reading). */
  partial: number;
}

export interface TopPost extends PostSummary { gain: MetricValues; partial: boolean; since?: string }

export interface Overview {
  range: { from: string; to: string };
  platforms: PlatformInfo[];
  totals: PlatformTotals[];
  /** Daily views per platform (never summed across platforms). */
  series: Array<{ platform: SocialPlatform; days: Array<{ day: string; views: number | null }> }>;
  top: TopPost[];
  postCount: number;
  lastReadAt: string | null;
}

function totalsFor(platform: SocialPlatform, posts: ISocialPost[], snaps: Map<string, Snap[]>, from: string, to: string, tops: TopPost[], userId: string): PlatformTotals {
  const gains: MetricValues[] = [];
  const weights: Array<{ avgViewSec?: number; views?: number }> = [];
  let partial = 0;
  let count = 0;
  for (const p of posts.filter((x) => x.platform === platform)) {
    const s = snaps.get(String(p._id)) ?? [];
    if (!s.length) continue;
    const g = rangeGain(s, from, to, publishedDay(p));
    if (!Object.keys(g.values).length) continue;
    count++;
    if (g.partial) partial++;
    gains.push(g.values);
    weights.push({ avgViewSec: p.metrics?.latest?.avgViewSec, views: g.values.views });
    tops.push({ ...summary(p, userId), gain: g.values, partial: g.partial, since: g.since });
  }
  return { platform, posts: count, values: sumValues(gains), avgViewSec: weightedAvgViewSec(weights), partial };
}

function seriesFor(platform: SocialPlatform, posts: ISocialPost[], snaps: Map<string, Snap[]>, days: string[]): Overview['series'][number] {
  const perDay = new Map<string, number>();
  let any = false;
  for (const p of posts.filter((x) => x.platform === platform)) {
    for (const [day, v] of dailyGains(snaps.get(String(p._id)) ?? [], publishedDay(p))) {
      if (v.views === undefined) continue;
      any = true;
      perDay.set(day, (perDay.get(day) ?? 0) + v.views);
    }
  }
  // A day without a reading is unknown (null), not zero, until the first reading of the platform.
  const first = [...perDay.keys()].sort()[0];
  return { platform, days: days.map((day) => ({ day, views: !any || !first || day < first ? null : Math.round(perDay.get(day) ?? 0) })) };
}

/** The number a post is ranked by: its views, or impressions where the platform gives no views (LinkedIn). */
const headline = (v: MetricValues): number => v.views ?? v.impressions ?? -1;

export async function overview(userId: string, q: { from?: unknown; to?: unknown }): Promise<Overview> {
  const { ws } = await currentWorkspace(userId);
  const range = parseRange(q);
  const { posts, snaps } = await loadPosts(ws._id, {}, range.to);
  const tops: TopPost[] = [];
  const totals = PLATFORMS.map((p) => totalsFor(p, posts, snaps, range.from, range.to, tops, userId));
  const days = dayList(range.from, range.to);
  const last = posts.map((p) => p.metrics?.lastAt?.getTime() ?? 0).reduce((a, b) => Math.max(a, b), 0);
  return {
    range, platforms: await platformInfo(ws._id), totals, series: PLATFORMS.map((p) => seriesFor(p, posts, snaps, days)),
    top: tops.sort((a, b) => headline(b.gain) - headline(a.gain)).slice(0, 20),
    postCount: posts.length, lastReadAt: last ? new Date(last).toISOString() : null,
  };
}

export interface PostDetail {
  post: PostSummary;
  metrics: ReturnType<typeof availability>;
  /** Lifetime totals per reading day, and what each day added. */
  trend: Array<{ day: string; total: MetricValues; gain: MetricValues }>;
}

export async function postDetail(userId: string, postId: string): Promise<PostDetail> {
  const p = await postFor(userId, postId, false);
  if (p.status !== 'published') throw new InsightError(409, 'Results start once the post is published.');
  const { snaps } = await loadPosts(p.workspaceId as Id, { _id: p._id });
  const s = (snaps.get(String(p._id)) ?? []).sort((a, b) => (a.day < b.day ? -1 : 1));
  const gains = dailyGains(s, publishedDay(p));
  const acc = await SocialAccount.findById(p.accountId).select('scopes').lean<{ scopes?: string[] }>();
  const analytics = acc ? grants(p.platform, acc.scopes ?? [], 'analytics') : false;
  const days = s.length ? dayList(s[0].day, s[s.length - 1].day) : [];
  let total: MetricValues = {};
  const trend = days.map((day) => {
    total = s.find((x) => x.day === day)?.values ?? total;
    return { day, total, gain: gains.get(day) ?? {} };
  });
  return { post: summary(p, userId), metrics: availability(p.platform, analytics), trend };
}

export interface RecordingRollup {
  posts: PostSummary[];
  byPlatform: Array<{ platform: SocialPlatform; posts: number; clips: number; totals: MetricValues }>;
}

/** Everything posted from one take, lifetime totals per platform. */
export async function recordingRollup(userId: string, recordingId: string): Promise<RecordingRollup> {
  if (!mongoose.Types.ObjectId.isValid(recordingId)) throw new InsightError(404, 'That recording was not found.');
  const { ws } = await currentWorkspace(userId);
  const { posts } = await loadPosts(ws._id, { recordingId: new mongoose.Types.ObjectId(recordingId) });
  const byPlatform = PLATFORMS.map((platform) => {
    const mine = posts.filter((p) => p.platform === platform);
    return { platform, posts: mine.length, clips: mine.filter((p) => p.source.kind === 'clip').length, totals: sumValues(mine.map((p) => p.metrics?.latest ?? {})) };
  }).filter((x) => x.posts > 0);
  return { posts: posts.map((p) => summary(p, userId)), byPlatform };
}

export interface ScoringInsight {
  minClips: number;
  platforms: Array<{
    platform: SocialPlatform;
    n: number;
    rho: number | null;
    sentence: string;
    points: Array<{ postId: string; score: number; views7d: number; title: string }>;
    /** Clips posted but not yet a week old. */
    waiting: number;
  }>;
}

/** The moment score at posting against views a week in, per platform (Spearman rank correlation). */
export async function scoringInsight(userId: string): Promise<ScoringInsight> {
  const { ws } = await currentWorkspace(userId);
  const rows = await outcomesForScoring(ws._id);
  const { posts } = await loadPosts(ws._id, { 'source.kind': 'clip' });
  const titles = new Map(posts.map((p) => [String(p._id), summary(p, userId).title]));
  return {
    minClips: MIN_CLIPS_FOR_VERDICT,
    platforms: PLATFORMS.map((platform) => {
      const mine = rows.filter((r) => r.platform === platform);
      const done = mine.filter((r) => typeof r.views7d === 'number');
      const rho = spearman(done.map((r) => r.predictedScore), done.map((r) => r.views7d as number));
      return {
        platform, n: done.length, rho: rho === null ? null : Math.round(rho * 100) / 100, sentence: verdict(rho, done.length), waiting: mine.length - done.length,
        points: done.map((r) => ({ postId: r.postId, score: r.predictedScore, views7d: r.views7d as number, title: titles.get(r.postId) ?? 'Clip' })),
      };
    }).filter((x) => x.n + x.waiting > 0),
  };
}
