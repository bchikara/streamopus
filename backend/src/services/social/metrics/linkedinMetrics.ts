import type { MetricValues } from '../../../models/PostMetrics';
import { LI_API, linkedinFailure } from '../linkedinApi';
import { liPostAnalytics } from '../oauthLx';
import { asRecord, asString, jsonOf, SocialError } from '../types';
import type { FetchContext, FetchResult, FetchTarget, MetricsFetcher } from './types';

/**
 * LinkedIn results, both from the Community Management API (LinkedIn must
 * approve the app: LINKEDIN_POST_ANALYTICS; until then nothing is read).
 * - A member's own post: GET /rest/memberCreatorPostAnalytics?q=entity
 *   (r_member_postAnalytics), one call per metric: IMPRESSION, MEMBERS_REACHED,
 *   REACTION, COMMENT, RESHARE, aggregation TOTAL. Five calls a post, so a
 *   post is read in full or not at all.
 * - A Company Page post: GET /rest/organizationalEntityShareStatistics
 *   ?q=organizationalEntity (r_organization_social), up to 20 posts of one
 *   page per call: impressionCount, uniqueImpressionsCount, likeCount,
 *   commentCount, shareCount, clickCount.
 * LinkedIn gives no video views through either. A 404 means the post is
 * gone; a 429 waits until midnight UTC (linkedinApi.ts); a 403 means the
 * analytics permission is missing (Allow results again).
 * OWNER-CONFIRM: response shapes against a real app once approved.
 */

export const LI_ORG_BATCH = 20;
const MEMBER_METRICS: Array<[string, keyof MetricValues]> = [
  ['IMPRESSION', 'impressions'], ['MEMBERS_REACHED', 'reach'], ['REACTION', 'likes'], ['COMMENT', 'comments'], ['RESHARE', 'shares'],
];

const headers = (token: string, version: string): Record<string, string> => ({
  authorization: `Bearer ${token}`, 'linkedin-version': version, 'x-restli-protocol-version': '2.0.0',
});

const count = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);

/** urn:li:share:1 -> share, urn:li:ugcPost:2 -> ugcPost (the key LinkedIn's finders take). */
export const urnKind = (urn: string): 'share' | 'ugcPost' | null => {
  const m = /^urn:li:(share|ugcPost):/.exec(urn);
  return m ? (m[1] as 'share' | 'ugcPost') : null;
};

async function getJson(ctx: FetchContext, url: string): Promise<{ status: number; body: Record<string, unknown> }> {
  let res: Response;
  try {
    res = await ctx.http(url, { headers: headers(ctx.token, ctx.apiVersion ?? '') });
  } catch {
    throw new SocialError('transient', 'LinkedIn did not answer. Cue will try again.');
  }
  return { status: res.status, body: asRecord(await jsonOf(res)) };
}

function failure(status: number, body: unknown, now: number): SocialError {
  if (status === 403) return new SocialError('reconnect', 'Cue is missing permission to read this LinkedIn account’s post analytics. Press Allow results on Library > Results.', status, 'analytics');
  return linkedinFailure(status, body, now);
}

/** One member post's five totals, or null when LinkedIn no longer has it. */
export async function memberPost(ctx: FetchContext, urn: string): Promise<MetricValues | null> {
  const kind = urnKind(urn);
  if (!kind) return null;
  const v: MetricValues = {};
  for (const [type, key] of MEMBER_METRICS) {
    const q = `q=entity&entity=(${kind}:${encodeURIComponent(urn)})&queryType=${type}&aggregation=TOTAL`;
    const r = await getJson(ctx, `${LI_API}/rest/memberCreatorPostAnalytics?${q}`);
    if (r.status === 404) return null;
    if (r.status !== 200) throw failure(r.status, r.body, ctx.now);
    const els = Array.isArray(r.body.elements) ? r.body.elements : [];
    const n = els.reduce<number | undefined>((a, e) => { const c = count(asRecord(e).count); return c === undefined ? a : (a ?? 0) + c; }, undefined);
    if (n !== undefined) v[key] = n;
  }
  return v;
}

/** Share statistics of up to 20 posts of one Company Page, by post urn. */
export async function orgPosts(ctx: FetchContext, org: string, urns: string[]): Promise<Map<string, MetricValues>> {
  const list = (kind: 'share' | 'ugcPost'): string => urns.filter((u) => urnKind(u) === kind).map(encodeURIComponent).join(',');
  const parts = [`q=organizationalEntity`, `organizationalEntity=${encodeURIComponent(org)}`];
  if (list('share')) parts.push(`shares=List(${list('share')})`);
  if (list('ugcPost')) parts.push(`ugcPosts=List(${list('ugcPost')})`);
  const r = await getJson(ctx, `${LI_API}/rest/organizationalEntityShareStatistics?${parts.join('&')}`);
  if (r.status !== 200) throw failure(r.status, r.body, ctx.now);
  const out = new Map<string, MetricValues>();
  for (const raw of Array.isArray(r.body.elements) ? r.body.elements : []) {
    const e = asRecord(raw);
    const urn = asString(e.share) || asString(e.ugcPost);
    const s = asRecord(e.totalShareStatistics);
    if (!urn) continue;
    const v: MetricValues = {};
    const put = (k: keyof MetricValues, x: unknown): void => { const c = count(x); if (c !== undefined) v[k] = c; };
    put('impressions', s.impressionCount); put('reach', s.uniqueImpressionsCount); put('likes', s.likeCount);
    put('comments', s.commentCount); put('shares', s.shareCount); put('clicks', s.clickCount);
    out.set(urn, v);
  }
  return out;
}

const isOrg = (author: string | undefined): author is string => Boolean(author && author.startsWith('urn:li:organization:'));

async function fetchLinkedin(ctx: FetchContext, targets: FetchTarget[]): Promise<FetchResult> {
  const out: FetchResult = { values: new Map(), gone: [] };
  if (!ctx.analytics) return out;
  const byOrg = new Map<string, string[]>();
  for (const t of targets) {
    if (isOrg(t.author)) { byOrg.set(t.author, [...(byOrg.get(t.author) ?? []), t.videoId]); continue; }
    const v = await memberPost(ctx, t.videoId);
    if (v) out.values.set(t.videoId, v); else out.gone.push(t.videoId);
  }
  const quiet: string[] = [];
  for (const [org, urns] of byOrg) {
    for (let i = 0; i < urns.length; i += LI_ORG_BATCH) {
      const batch = urns.slice(i, i + LI_ORG_BATCH);
      const got = await orgPosts(ctx, org, batch);
      for (const u of batch) {
        const v = got.get(u);
        if (v) out.values.set(u, v); else quiet.push(u);
      }
    }
  }
  // A Company Page post LinkedIn has no statistics for yet is asked again tomorrow, not called gone.
  if (quiet.length) out.later = { ids: quiet, at: new Date(ctx.now + 24 * 3_600_000), message: 'LinkedIn has no numbers for this post yet.' };
  return out;
}

export const linkedinFetcher: MetricsFetcher = {
  platform: 'linkedin', ready: true, units: () => 0, needsAnalytics: true, fetch: fetchLinkedin,
  blocked: (cfg) => (liPostAnalytics(cfg.linkedin) ? undefined : 'LinkedIn results wait for LinkedIn to approve Cue for post analytics (Community Management API) on this server.'),
};
