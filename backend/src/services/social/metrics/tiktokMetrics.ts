import type { MetricValues } from '../../../models/PostMetrics';
import { TT_API, tiktokFailure } from '../tiktokApi';
import { asRecord, asString, jsonOf, SocialError } from '../types';
import type { FetchContext, FetchResult, FetchTarget, MetricsFetcher } from './types';

/**
 * TikTok results: Display API POST /v2/video/query/ with the creator's own
 * post ids (up to 20 per call; scope video.list), fields view_count,
 * like_count, comment_count, share_count. TikTok gives no watch time or
 * followers per video through this API. A draft still in the creator's
 * inbox has no post id and so no results until they post it in the app.
 */

export const TT_BATCH = 20;
const FIELDS = 'id,view_count,like_count,comment_count,share_count';

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);

export async function tiktokVideoQuery(ctx: Pick<FetchContext, 'http' | 'token'>, ids: string[]): Promise<Map<string, MetricValues>> {
  let res: Response;
  try {
    res = await ctx.http(`${TT_API}/video/query/?fields=${FIELDS}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${ctx.token}`, 'content-type': 'application/json; charset=UTF-8' },
      body: JSON.stringify({ filters: { video_ids: ids } }),
    });
  } catch {
    throw new SocialError('transient', 'TikTok did not answer. Cue will try again.');
  }
  const json = await jsonOf(res);
  const code = asString(asRecord(asRecord(json).error).code);
  if (res.status !== 200 || (code && code !== 'ok')) throw tiktokFailure(res.status, json);
  const out = new Map<string, MetricValues>();
  const videos = asRecord(asRecord(json).data).videos;
  for (const raw of Array.isArray(videos) ? videos : []) {
    const v = asRecord(raw);
    const id = asString(v.id) || (typeof v.id === 'number' ? String(v.id) : '');
    if (!id) continue;
    const m: MetricValues = {};
    const views = num(v.view_count); if (views !== undefined) m.views = views;
    const likes = num(v.like_count); if (likes !== undefined) m.likes = likes;
    const comments = num(v.comment_count); if (comments !== undefined) m.comments = comments;
    const shares = num(v.share_count); if (shares !== undefined) m.shares = shares;
    out.set(id, m);
  }
  return out;
}

async function fetchTiktok(ctx: FetchContext, targets: FetchTarget[]): Promise<FetchResult> {
  const values = new Map<string, MetricValues>();
  const gone: string[] = [];
  if (!ctx.analytics) return { values, gone };
  for (let i = 0; i < targets.length; i += TT_BATCH) {
    const ids = targets.slice(i, i + TT_BATCH).map((t) => t.videoId);
    const got = await tiktokVideoQuery(ctx, ids);
    for (const id of ids) {
      const v = got.get(id);
      if (v) values.set(id, v); else gone.push(id);
    }
  }
  return { values, gone };
}

export const tiktokFetcher: MetricsFetcher = { platform: 'tiktok', ready: true, units: () => 0, needsAnalytics: true, fetch: fetchTiktok };
