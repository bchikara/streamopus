import type { MetricValues } from '../../../models/PostMetrics';
import { YT_API, youtubeFailure } from '../youtubeApi';
import { asRecord, asString, jsonOf, SocialError, type Http } from '../types';
import type { FetchContext, FetchResult, FetchTarget, MetricsFetcher } from './types';

/**
 * YouTube results over plain REST.
 * - Data API v3 videos.list part=statistics (1 unit per call of up to 50
 *   ids, counted in the shared daily ledger): views, likes, comments, fresh
 *   within minutes. A video YouTube no longer returns is reported gone.
 * - Analytics API v2 reports, dimension=video filtered to the batch
 *   (yt-analytics.readonly, its own per-project quota, not Data API units):
 *   watch time, average view duration, shares, subscribers gained. These lag
 *   by about two days on Google's side. Without the scope, or when Google
 *   refuses the report for permission, the basic numbers still count.
 */

export const YT_ANALYTICS = 'https://youtubeanalytics.googleapis.com/v2/reports';
export const YT_BATCH = 50;
const ANALYTICS_METRICS = 'views,estimatedMinutesWatched,averageViewDuration,shares,subscribersGained';

const bearer = (token: string): Record<string, string> => ({ authorization: `Bearer ${token}` });

/** YouTube sends counts as strings; a hidden count (likes turned off) is absent. */
const count = (v: unknown): number | undefined => {
  const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) && n >= 0 ? n : undefined;
};

async function getJson(http: Http, url: string, token: string): Promise<{ status: number; body: unknown }> {
  try {
    const res = await http(url, { headers: bearer(token) });
    return { status: res.status, body: await jsonOf(res) };
  } catch {
    throw new SocialError('transient', 'YouTube did not answer. Cue will try again.');
  }
}

function batches<T>(xs: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size));
  return out;
}

/** Public counts for up to 50 videos (1 unit). */
export async function youtubeStatistics(http: Http, token: string, ids: string[]): Promise<Map<string, MetricValues>> {
  const r = await getJson(http, `${YT_API}/videos?part=statistics&id=${ids.map(encodeURIComponent).join(',')}&maxResults=${YT_BATCH}`, token);
  if (r.status !== 200) throw youtubeFailure(r.status, r.body);
  const items = asRecord(r.body).items;
  const out = new Map<string, MetricValues>();
  for (const it of Array.isArray(items) ? items : []) {
    const v = asRecord(it);
    const s = asRecord(v.statistics);
    const values: MetricValues = {};
    const views = count(s.viewCount); if (views !== undefined) values.views = views;
    const likes = count(s.likeCount); if (likes !== undefined) values.likes = likes;
    const comments = count(s.commentCount); if (comments !== undefined) values.comments = comments;
    if (asString(v.id)) out.set(asString(v.id), values);
  }
  return out;
}

const utcDay = (t: number): string => new Date(t).toISOString().slice(0, 10);

/** Lifetime analytics for a batch, or null when Google refuses it for permission (the basic numbers still count). */
export async function youtubeAnalytics(http: Http, token: string, ids: string[], since: Date, now: number): Promise<Map<string, MetricValues> | null> {
  const q = new URLSearchParams({
    ids: 'channel==MINE', startDate: utcDay(since.getTime() - 86_400_000), endDate: utcDay(now), metrics: ANALYTICS_METRICS,
    dimensions: 'video', filters: `video==${ids.join(',')}`, maxResults: String(YT_BATCH), sort: '-views',
  });
  const r = await getJson(http, `${YT_ANALYTICS}?${q.toString()}`, token);
  if (r.status === 403) {
    const f = youtubeFailure(r.status, r.body);
    if (f.kind === 'quota') throw f;
    return null;
  }
  if (r.status !== 200) throw youtubeFailure(r.status, r.body);
  const body = asRecord(r.body);
  const heads = (Array.isArray(body.columnHeaders) ? body.columnHeaders : []).map((h) => asString(asRecord(h).name));
  const at = (name: string): number => heads.indexOf(name);
  const out = new Map<string, MetricValues>();
  for (const row of Array.isArray(body.rows) ? body.rows : []) {
    if (!Array.isArray(row)) continue;
    const cell = (name: string): number | undefined => (at(name) >= 0 ? count(row[at(name)]) : undefined);
    const id = at('video') >= 0 ? asString(row[at('video')]) : '';
    if (!id) continue;
    const v: MetricValues = {};
    const minutes = cell('estimatedMinutesWatched'); if (minutes !== undefined) v.watchMinutes = minutes;
    const avg = cell('averageViewDuration'); if (avg !== undefined) v.avgViewSec = avg;
    const shares = cell('shares'); if (shares !== undefined) v.shares = shares;
    const subs = cell('subscribersGained'); if (subs !== undefined) v.subscribersGained = subs;
    out.set(id, v);
  }
  // A video with no views in the window has no row: its analytics are zero, not unknown.
  for (const id of ids) if (!out.has(id)) out.set(id, { watchMinutes: 0, avgViewSec: 0, shares: 0, subscribersGained: 0 });
  return out;
}

async function fetchYoutube(ctx: FetchContext, targets: FetchTarget[]): Promise<FetchResult> {
  const values = new Map<string, MetricValues>();
  const gone: string[] = [];
  for (const batch of batches(targets, YT_BATCH)) {
    const ids = batch.map((t) => t.videoId);
    const stats = await youtubeStatistics(ctx.http, ctx.token, ids);
    await ctx.spend(1);
    let extra: Map<string, MetricValues> | null = null;
    if (ctx.analytics) {
      const since = new Date(Math.min(...batch.map((t) => t.publishedAt.getTime())));
      extra = await youtubeAnalytics(ctx.http, ctx.token, ids, since, ctx.now);
      await ctx.call?.('youtube-analytics');
    }
    for (const id of ids) {
      const s = stats.get(id);
      if (!s) { gone.push(id); continue; }
      values.set(id, { ...(extra?.get(id) ?? {}), ...s });
    }
  }
  return { values, gone };
}

export const youtubeFetcher: MetricsFetcher = {
  platform: 'youtube', ready: true, units: (n) => Math.ceil(n / YT_BATCH), fetch: fetchYoutube,
};
