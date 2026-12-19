import type { MetricValues } from '../../../models/PostMetrics';
import { X_API, xFailure } from '../xApi';
import { asRecord, asString, isSocialError, jsonOf, SocialError } from '../types';
import type { FetchContext, FetchResult, FetchTarget, MetricsFetcher } from './types';
import { comingSoon } from '../../../utils/comingSoon';

/**
 * X results: GET /2/tweets?ids= (up to 100 posts a call, user token with
 * tweet.read, part of publishing).
 * - public_metrics: impression_count, like_count, reply_count,
 *   retweet_count, bookmark_count; the video's media public_metrics.view_count.
 * - non_public_metrics (the author's own posts, only while a post is under
 *   30 days old): url_link_clicks + user_profile_clicks as clicks. Asked for
 *   only for posts under 30 days; if X refuses those fields (plan or age),
 *   the call is made again with public metrics only. After 30 days the last
 *   clicks read are kept, since X stops giving them.
 * Reading posts needs a paid X API plan (the free plan answers 403
 * client-not-enrolled or 402): then nothing is shown and the post says why.
 * Rate limits: x-rate-limit-remaining 0 with more batches to go defers the
 * rest to x-rate-limit-reset; a 429 waits until then (xApi.ts xFailure).
 * OWNER-CONFIRM: the plan's read limits in the X developer portal.
 */

export const X_BATCH = 100;
const NON_PUBLIC_MS = 30 * 86_400_000;
export const X_PLAN_MESSAGE = `${comingSoon('X post results', true)} Cue shows no X numbers until then.`;

const count = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);

export function xMetricsUrl(ids: string[], nonPublic: boolean): string {
  const q = new URLSearchParams({
    ids: ids.join(','),
    'tweet.fields': nonPublic ? 'public_metrics,non_public_metrics' : 'public_metrics',
    expansions: 'attachments.media_keys',
    'media.fields': 'public_metrics',
  });
  return `${X_API}/tweets?${q.toString()}`;
}

/** A plan refusal (free tier, capped usage) in results words, kept apart so the sweep waits a week instead of a day. */
function resultsFailure(res: Response, body: unknown, now: number): SocialError {
  const e = xFailure(res, body, now);
  if (e.status === 402 || /client-not-enrolled|usage-capped|credits|plan/i.test(e.reason)) return new SocialError('fatal', X_PLAN_MESSAGE, e.status, 'plan');
  if (e.kind === 'reconnect') return new SocialError('reconnect', 'Cue is missing permission to read this X account’s posts. Reconnect it in Settings > Publishing accounts.', e.status, e.reason);
  return e;
}

interface Page { values: Map<string, MetricValues>; remaining: number | null; resetAt: Date | null }

export function parseTweets(body: unknown): Map<string, MetricValues> {
  const b = asRecord(body);
  const views = new Map<string, number>();
  for (const raw of Array.isArray(asRecord(b.includes).media) ? asRecord(b.includes).media as unknown[] : []) {
    const m = asRecord(raw);
    const n = count(asRecord(m.public_metrics).view_count);
    if (asString(m.media_key) && n !== undefined) views.set(asString(m.media_key), n);
  }
  const out = new Map<string, MetricValues>();
  for (const raw of Array.isArray(b.data) ? b.data : []) {
    const t = asRecord(raw);
    const id = asString(t.id);
    if (!id) continue;
    const pm = asRecord(t.public_metrics);
    const v: MetricValues = {};
    const put = (k: keyof MetricValues, x: unknown): void => { const c = count(x); if (c !== undefined) v[k] = c; };
    put('impressions', pm.impression_count); put('likes', pm.like_count); put('comments', pm.reply_count);
    put('shares', pm.retweet_count); put('saves', pm.bookmark_count);
    const keys = asRecord(t.attachments).media_keys;
    const played = (Array.isArray(keys) ? keys : []).map((k) => views.get(asString(k))).find((n) => n !== undefined);
    if (played !== undefined) v.views = played;
    const np = asRecord(t.non_public_metrics);
    const link = count(np.url_link_clicks);
    const profile = count(np.user_profile_clicks);
    if (link !== undefined || profile !== undefined) v.clicks = (link ?? 0) + (profile ?? 0);
    out.set(id, v);
  }
  return out;
}

async function call(ctx: FetchContext, url: string): Promise<{ res: Response; body: unknown }> {
  try {
    const res = await ctx.http(url, { headers: { authorization: `Bearer ${ctx.token}` } });
    return { res, body: await jsonOf(res) };
  } catch {
    throw new SocialError('transient', 'X did not answer. Cue will try again.');
  }
}

async function page(ctx: FetchContext, ids: string[], nonPublic: boolean): Promise<Page & { refusedNonPublic: boolean }> {
  let { res, body } = await call(ctx, xMetricsUrl(ids, nonPublic));
  let refusedNonPublic = false;
  if (nonPublic && (res.status === 400 || res.status === 403)) {
    const e = resultsFailure(res, body, ctx.now);
    if (e.reason === 'plan') throw e;
    refusedNonPublic = true;
    ({ res, body } = await call(ctx, xMetricsUrl(ids, false)));
  }
  if (res.status !== 200) throw resultsFailure(res, body, ctx.now);
  const remaining = res.headers.get('x-rate-limit-remaining');
  const reset = Number(res.headers.get('x-rate-limit-reset') ?? '');
  return {
    values: parseTweets(body), refusedNonPublic,
    remaining: remaining === null ? null : Number(remaining),
    resetAt: Number.isFinite(reset) && reset > 0 ? new Date(reset * 1000) : null,
  };
}

async function fetchX(ctx: FetchContext, targets: FetchTarget[]): Promise<FetchResult> {
  const out: FetchResult = { values: new Map(), gone: [] };
  const recent = targets.filter((t) => ctx.now - t.publishedAt.getTime() < NON_PUBLIC_MS);
  const older = targets.filter((t) => !recent.includes(t));
  const groups: Array<{ list: FetchTarget[]; nonPublic: boolean }> = [];
  for (let i = 0; i < recent.length; i += X_BATCH) groups.push({ list: recent.slice(i, i + X_BATCH), nonPublic: true });
  for (let i = 0; i < older.length; i += X_BATCH) groups.push({ list: older.slice(i, i + X_BATCH), nonPublic: false });
  let nonPublicOk = true;
  for (const [gi, g] of groups.entries()) {
    let p: Awaited<ReturnType<typeof page>>;
    try {
      p = await page(ctx, g.list.map((t) => t.videoId), g.nonPublic && nonPublicOk);
    } catch (error) {
      if (isSocialError(error) && error.kind === 'quota' && out.values.size) {
        const rest = groups.slice(gi).flatMap((x) => x.list.map((t) => t.videoId));
        out.later = { ids: rest, at: (error as SocialError & { retryAt?: Date }).retryAt ?? new Date(ctx.now + 15 * 60_000), message: 'X asked Cue to wait; the rest are read when X allows it.' };
        return out;
      }
      throw error;
    }
    if (p.refusedNonPublic) nonPublicOk = false;
    for (const t of g.list) {
      const v = p.values.get(t.videoId);
      if (!v) { out.gone.push(t.videoId); continue; }
      // X stops giving clicks after 30 days: keep the last ones read.
      if (v.clicks === undefined && t.latest?.clicks !== undefined) v.clicks = t.latest.clicks;
      out.values.set(t.videoId, v);
    }
    const rest = groups.slice(gi + 1).flatMap((x) => x.list.map((t) => t.videoId));
    if (rest.length && p.remaining === 0) {
      out.later = { ids: rest, at: p.resetAt && p.resetAt.getTime() > ctx.now ? p.resetAt : new Date(ctx.now + 15 * 60_000), message: 'X’s rate limit for Cue is used up for now; the rest are read when it resets.' };
      break;
    }
  }
  return out;
}

export const xFetcher: MetricsFetcher = {
  platform: 'x', ready: true, units: () => 0, fetch: fetchX,
  limits: () => 'X gives these only on a paid X API plan; without one Cue shows no X numbers rather than guess.',
};
