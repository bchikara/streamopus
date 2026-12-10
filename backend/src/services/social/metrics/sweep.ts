import mongoose from 'mongoose';
import { SocialPost, type ISocialPost } from '../../../models/SocialPost';
import { PostMetricSnapshot, type MetricValues } from '../../../models/PostMetrics';
import { Clip } from '../../../models/Clip';
import { Export } from '../../../models/Project';
import { logger } from '../../../utils/logger';
import { accountById, fetchHttp, tokenDepsFor } from '../accounts';
import { isSetUp, socialConfig, type SocialConfig } from '../config';
import { grants } from '../oauth';
import { canAfford, nextReset, pacificDay, type QuotaStore } from '../quota';
import { countCall, mongoQuotaStore } from '../quotaStore';
import { withToken } from '../tokens';
import { isSocialError, type Http } from '../types';
import { FETCHERS } from './fetchers';
import { failureDelay, nextFetchDelay, utcDay } from './snapshotMath';
import { recordOutcome } from './outcomes';
import { rankScoreOf } from '../../momentScore/rankScore';
import { ANALYTICS_NAME, ANALYTICS_PLATFORMS, type AnalyticsPlatform, type FetchTarget } from './types';

/**
 * One pass of the results sweep (queues/socialMetricsQueue.ts): published
 * posts whose next reading is due, oldest due first, grouped per connected
 * account so one token and one batched call serve many posts. Each reading
 * is stored as that day's snapshot, the post's next reading is planned by
 * its age (snapshotMath.nextFetchDelay), and a failure backs off on its own
 * post without stopping the others. YouTube calls are counted in the shared
 * daily ledger and never spend the units kept for uploads.
 */

type Id = mongoose.Types.ObjectId;
const KEEP_MS = 400 * 86_400_000;
const LATER_MS = 7 * 86_400_000;

export interface SweepDeps {
  http: Http;
  now: number;
  cfg: SocialConfig;
  quota: QuotaStore;
  /** Most posts read in one pass. */
  limit: number;
}

export interface SweepResult { read: number; failed: number; deferred: number }

let testDeps: Partial<SweepDeps> = {};
/** For checks only: what queued passes use instead of the network and the server's config. */
export const useSweepDeps = (deps: Partial<SweepDeps>): void => { testDeps = deps; };

const defaults = (): SweepDeps => ({ http: fetchHttp, now: Date.now(), cfg: socialConfig(), quota: mongoQuotaStore, limit: 500, ...testDeps });

/**
 * The platform's id of the post, or '' when Cue does not know it (a TikTok
 * draft, an only-me post). Posts made before platformPostId was stored: the
 * YouTube video id and the Instagram media / Facebook video id are the
 * remoteId once published; the LinkedIn urn and the X post id are in the
 * saved link.
 */
export function videoIdOf(p: Pick<ISocialPost, 'platform' | 'remoteId' | 'platformPostId' | 'url'>): string {
  if (p.platformPostId) return p.platformPostId;
  if (p.platform === 'youtube' || p.platform === 'instagram' || p.platform === 'facebook') return p.remoteId || '';
  if (p.platform === 'linkedin') return /\/feed\/update\/(urn:li:(?:share|ugcPost):\d+)/.exec(p.url ?? '')?.[1] ?? '';
  if (p.platform === 'x') return /\/status\/(\d+)/.exec(p.url ?? '')?.[1] ?? '';
  return '';
}

const NO_ID: Partial<Record<string, string>> = {
  tiktok: 'TikTok did not give this post a public id, so its results cannot be read (drafts and only-me posts).',
};

async function plan(postIds: unknown[], set: Record<string, unknown>, unset: Record<string, 1> = {}): Promise<void> {
  if (!postIds.length) return;
  const update: Record<string, unknown> = { $set: set };
  if (Object.keys(unset).length) update.$unset = unset;
  await SocialPost.updateMany({ _id: { $in: postIds } }, update);
}

/** Older posts have no take or score on them: found once from the clip or export they came from. */
async function backfill(p: ISocialPost): Promise<void> {
  if (p.recordingId && (p.source.kind !== 'clip' || p.clipScore !== undefined)) return;
  const src = p.source.kind === 'clip'
    ? await Clip.findById(p.source.id).select('recordingId').lean<{ recordingId?: Id; score?: number }>()
    : await Export.findById(p.source.id).select('recordingId').lean<{ recordingId?: Id; score?: number }>();
  if (!src) return;
  const set: Record<string, unknown> = {};
  if (!p.recordingId && src.recordingId) { set.recordingId = src.recordingId; p.recordingId = src.recordingId; }
  // Older posts: the clip's rank score now (AI moment score when current, else Clip.score), the same one posts.ts records at posting.
  const score = p.source.kind === 'clip' && p.clipScore === undefined ? await rankScoreOf(String(p.source.id)) : undefined;
  if (score !== undefined) { set.clipScore = score; p.clipScore = score; }
  if (Object.keys(set).length) await SocialPost.updateOne({ _id: p._id }, { $set: set });
}

async function saveReading(p: ISocialPost, values: MetricValues, now: number): Promise<void> {
  const published = p.publishedAt?.getTime() ?? now;
  const expiresAt = p.purgeAt ?? new Date(published + KEEP_MS);
  await PostMetricSnapshot.updateOne(
    { postId: p._id, day: utcDay(now) },
    { $set: { values, takenAt: new Date(now), workspaceId: p.workspaceId, userId: p.userId, accountId: p.accountId, platform: p.platform, recordingId: p.recordingId, expiresAt } },
    { upsert: true },
  );
  await SocialPost.updateOne({ _id: p._id }, {
    $set: { 'metrics.lastAt': new Date(now), 'metrics.nextAt': new Date(now + nextFetchDelay(now - published)), 'metrics.failures': 0, 'metrics.latest': values },
    $unset: { 'metrics.error': 1 },
  });
  if (p.source.kind === 'clip' && typeof p.clipScore === 'number') await recordOutcome(p, values, now, expiresAt);
}

async function failAll(posts: ISocialPost[], error: unknown, deps: SweepDeps): Promise<number> {
  const e = isSocialError(error) ? error : null;
  if (e?.kind === 'quota') {
    // The platform's own wait (X reset, LinkedIn midnight UTC, Meta's regain time), else YouTube's Pacific reset.
    const at = (e as { retryAt?: Date }).retryAt ?? new Date(nextReset(deps.now).getTime() + 5 * 60_000);
    await plan(posts.map((p) => p._id), { 'metrics.nextAt': at, 'metrics.error': e.message });
    return 0;
  }
  if (e?.reason === 'plan') {
    // A plan or approval the server owner must change: asked again in a week, not every day.
    await skip(posts, e.message, deps);
    return 0;
  }
  if (e?.kind === 'reconnect') {
    await plan(posts.map((p) => p._id), { 'metrics.nextAt': new Date(deps.now + 24 * 3_600_000), 'metrics.error': e.message });
    return posts.length;
  }
  for (const p of posts) {
    const failures = (p.metrics?.failures ?? 0) + 1;
    await plan([p._id], { 'metrics.failures': failures, 'metrics.nextAt': new Date(deps.now + failureDelay(failures)), 'metrics.error': e?.message ?? 'Results could not be read. Cue will try again.' });
  }
  logger.warn('Post results reading failed', { posts: posts.length, error: (error as Error)?.message });
  return posts.length;
}

/** Posts Cue cannot read: said once on the post, asked again in a week (a reconnect or a merge may change it). */
async function skip(posts: ISocialPost[], message: string, deps: SweepDeps): Promise<void> {
  await plan(posts.map((p) => p._id), { 'metrics.nextAt': new Date(deps.now + LATER_MS), 'metrics.error': message });
}

/** Whether YouTube units for `units` are free beyond the uploads' reserve; if not, the posts wait for the reset. */
async function youtubeAllows(posts: ISocialPost[], units: number, deps: SweepDeps): Promise<boolean> {
  const limit = Math.max(0, deps.cfg.youtube.dailyQuota - deps.cfg.youtube.metricsReserve);
  const ok = await canAfford(deps.quota, limit, units, deps.now);
  if (ok.ok) return true;
  await plan(posts.map((p) => p._id), { 'metrics.nextAt': ok.retryAt, 'metrics.error': "Waiting for YouTube's daily limit to reset; uploads go first." });
  return false;
}

/** One post as its platform's reader needs it. */
const targetOf = (p: ISocialPost): FetchTarget => {
  const author = (p.linkedin as { author?: unknown } | undefined)?.author;
  return {
    postId: String(p._id), videoId: videoIdOf(p), publishedAt: p.publishedAt ?? p.createdAt, latest: p.metrics?.latest,
    ...(typeof author === 'string' && author !== 'member' ? { author } : {}),
  };
};

/** Posts this account cannot be read for right now (blocked, not allowed, no id) are said once; the rest go on to the reader. */
async function readable(acc: { name: string }, platform: AnalyticsPlatform, posts: ISocialPost[], analytics: boolean, deps: SweepDeps): Promise<ISocialPost[]> {
  const fetcher = FETCHERS[platform];
  const name = ANALYTICS_NAME[platform];
  const blocked = !fetcher.fetch ? 'Cue does not read results for this platform yet.' : fetcher.blocked?.(deps.cfg);
  if (blocked) { await skip(posts, blocked, deps); return []; }
  if (fetcher.needsAnalytics && !analytics) { await skip(posts, `Reconnect ${acc.name} in Settings to let Cue read its ${name} results.`, deps); return []; }
  await skip(posts.filter((p) => !videoIdOf(p)), NO_ID[platform] ?? `${name} did not give this post an id, so its results cannot be read.`, deps);
  return posts.filter((p) => videoIdOf(p));
}

async function readAccount(accountId: string, posts: ISocialPost[], deps: SweepDeps): Promise<SweepResult> {
  const r: SweepResult = { read: 0, failed: 0, deferred: 0 };
  const acc = await accountById(accountId);
  if (!acc) { await skip(posts, 'The account was disconnected, so its results are no longer read.', deps); return { ...r, deferred: posts.length }; }
  const platform = acc.platform as AnalyticsPlatform;
  const fetcher = FETCHERS[platform];
  if (!fetcher?.fetch) { await skip(posts, 'Cue does not read results for this platform yet.', deps); return { ...r, deferred: posts.length }; }
  const fetch = fetcher.fetch;
  const analytics = grants(platform, acc.scopes ?? [], 'analytics');
  const withId = await readable(acc, platform, posts, analytics, deps);
  r.deferred += posts.length - withId.length;
  if (!withId.length) return r;
  const units = fetcher.units?.(withId.length) ?? 0;
  if (platform === 'youtube' && !(await youtubeAllows(withId, units, deps))) return { ...r, deferred: r.deferred + withId.length };
  try {
    const got = await withToken(acc, tokenDepsFor(acc, deps.http, deps.cfg), (token) => fetch({
      http: deps.http, token, analytics, now: deps.now, apiVersion: deps.cfg.linkedin.apiVersion,
      spend: (n) => deps.quota.add(pacificDay(deps.now), n),
      call: (api) => countCall(api, pacificDay(deps.now)),
    }, withId.map(targetOf)));
    for (const p of withId) {
      const v = got.values.get(videoIdOf(p));
      if (v) { await saveReading(p, v, deps.now); r.read++; }
    }
    const gone = withId.filter((p) => got.gone.includes(videoIdOf(p)));
    await skip(gone, `The post is no longer on ${ANALYTICS_NAME[platform]}, or is not public.`, deps);
    const later = got.later ? withId.filter((p) => got.later?.ids.includes(videoIdOf(p))) : [];
    if (got.later && later.length) await plan(later.map((p) => p._id), { 'metrics.nextAt': got.later.at, 'metrics.error': got.later.message });
    r.deferred += gone.length + later.length;
  } catch (error) {
    r.failed += await failAll(withId, error, deps);
  }
  return r;
}

/** One pass: due posts of platforms set up on this server, grouped per account. */
export async function sweepMetrics(over: Partial<SweepDeps> = {}): Promise<SweepResult> {
  const deps = { ...defaults(), ...over };
  const platforms = ANALYTICS_PLATFORMS.filter((p) => isSetUp(deps.cfg, p));
  const total: SweepResult = { read: 0, failed: 0, deferred: 0 };
  if (!platforms.length) return total;
  const due = await SocialPost.find({
    // A post deleted on the platform from Cue (AI activity undo) has no results left to read.
    status: 'published', platform: { $in: platforms }, removedAt: { $exists: false },
    $or: [{ 'metrics.nextAt': { $lte: new Date(deps.now) } }, { 'metrics.nextAt': { $exists: false } }],
  }).sort({ 'metrics.nextAt': 1 }).limit(deps.limit);
  const byAccount = new Map<string, ISocialPost[]>();
  for (const p of due) {
    await backfill(p);
    const k = String(p.accountId);
    byAccount.set(k, [...(byAccount.get(k) ?? []), p]);
  }
  for (const [accountId, posts] of byAccount) {
    const r = await readAccount(accountId, posts, deps);
    total.read += r.read; total.failed += r.failed; total.deferred += r.deferred;
  }
  return total;
}
