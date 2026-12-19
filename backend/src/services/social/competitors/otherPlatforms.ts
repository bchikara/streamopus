import { GRAPH, graph, quotaError } from '../metaGraph';
import { X_API } from '../xApi';
import { asRecord, asString, isSocialError, jsonOf, SocialError, type Http } from '../types';
import { averageOf } from '../../../utils/competitorRules';

/**
 * Public numbers of other people's Instagram and X accounts, through the
 * official APIs only (no scraping, no unofficial endpoints).
 *
 * Instagram: Business Discovery (developers.facebook.com/docs/instagram-
 * platform/instagram-graph-api/reference/ig-user/business_discovery, checked
 * 2026-12) on the workspace's own connected Instagram professional account:
 * `GET /{own-ig-id}?fields=business_discovery.username(name){...}` with
 * followers_count, media_count and the latest 10 media's like_count,
 * comments_count, timestamp. Needs instagram_basic, instagram_manage_insights
 * and pages_read_engagement (Cue's publishing + "Allow results" scopes) and
 * Meta App Review. Only Business and Creator accounts answer (personal ones,
 * age-gated ones and unknown names are refused, code 110/100). The docs name
 * a User token; Cue calls with the Page token it holds (OWNER-CONFIRM on a
 * real account).
 *
 * X: users lookup (docs.x.com/x-api/users) `GET /2/users/by/username/:name`
 * and `GET /2/users?ids=` (100 a call), user.fields=public_metrics
 * (followers_count, post_count; older answers say tweet_count), with the
 * connected X account's user token (tweet.read users.read, part of
 * publishing). Every call is billed on X's pay-per-use or paid plan.
 */

export interface PublicAccount {
  /** Cue's id: `ig:<id>` or `x:<id>`. */
  id: string;
  handle: string;
  title: string;
  followers?: number;
  posts: number;
  avgEngagement?: number;
  recent: number;
}

const count = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);
const IG_MEDIA = 'media.limit(10){like_count,comments_count,timestamp}';

export const igDiscoveryFields = (username: string): string => `business_discovery.username(${username}){id,username,name,followers_count,media_count,${IG_MEDIA}}`;

/** An IG user node (own read or business_discovery) as public numbers. */
export function parseIgNode(node: Record<string, unknown>, now: number): PublicAccount {
  const media = asRecord(node.media).data;
  const items = (Array.isArray(media) ? media : []).map((m) => asRecord(m));
  const engagement = items.map((m) => {
    const likes = count(m.like_count);
    return likes === undefined ? NaN : likes + (count(m.comments_count) ?? 0);
  });
  const avg = averageOf(engagement);
  const username = asString(node.username);
  return {
    id: `ig:${asString(node.id)}`, handle: username ? `@${username}` : '', title: asString(node.name) || username,
    followers: count(node.followers_count), posts: count(node.media_count) ?? 0,
    ...(avg !== null ? { avgEngagement: avg } : {}),
    recent: items.filter((m) => Date.parse(asString(m.timestamp)) >= now - 30 * 86_400_000).length,
  };
}

/** A Business/Creator account by username; null when Instagram has none it will share. */
export async function igPublic(http: Http, token: string, ownIgId: string, username: string, now: number): Promise<PublicAccount | null> {
  try {
    const r = await graph(http, `${GRAPH}/${encodeURIComponent(ownIgId)}?fields=${encodeURIComponent(igDiscoveryFields(username))}`, { token });
    const node = asRecord(r.body.business_discovery);
    return asString(node.id) ? parseIgNode(node, now) : null;
  } catch (error) {
    if (isSocialError(error) && error.kind === 'fatal' && /^(110|100)(\/|$)/.test(error.reason)) return null;
    throw error;
  }
}

/** The workspace's own Instagram account's public numbers. */
export async function igOwn(http: Http, token: string, igId: string, now: number): Promise<PublicAccount> {
  const r = await graph(http, `${GRAPH}/${encodeURIComponent(igId)}?fields=${encodeURIComponent(`id,username,name,followers_count,media_count,${IG_MEDIA}`)}`, { token });
  return parseIgNode({ id: igId, ...r.body }, now);
}

/** X's answer as a plain SocialError for reading accounts (xApi.ts xFailure speaks of posting). */
export function xReadFailure(status: number, headers: Headers, body: unknown, now: number): SocialError {
  const b = asRecord(body);
  const reason = asString(b.reason) || asString(b.title);
  if (status === 401) return new SocialError('auth', 'X asked Cue to sign in again.', status);
  if (status === 429) {
    const reset = Number(headers.get('x-rate-limit-reset') ?? '') * 1000;
    return quotaError('X asked Cue to wait. Cue reads the accounts again later.', new Date(reset > now ? reset : now + 15 * 60_000), status, 'rate-limited');
  }
  if (status === 402 || /usage-capped|client-not-enrolled|credits/i.test(reason)) {
    return new SocialError('fatal', "Cue's X API plan does not allow reading accounts right now.", status, reason || 'plan');
  }
  if (status >= 500 || status === 0) return new SocialError('transient', 'X did not answer. Cue will try again.', status);
  if (status === 403) return new SocialError('reconnect', 'Cue no longer has access to read X. Reconnect your X account in Settings > Publishing accounts.', status, reason);
  return new SocialError('fatal', 'X refused to share these accounts.', status, reason);
}

async function xGet(http: Http, token: string, url: string, now: number): Promise<Record<string, unknown>> {
  let res: Response;
  let body: unknown;
  try {
    res = await http(url, { headers: { authorization: `Bearer ${token}` } });
    body = await jsonOf(res);
  } catch {
    throw new SocialError('transient', 'X did not answer. Cue will try again.');
  }
  if (res.status !== 200) throw xReadFailure(res.status, res.headers, body, now);
  return asRecord(body);
}

export function parseXUser(raw: unknown): PublicAccount | null {
  const u = asRecord(raw);
  const id = asString(u.id);
  if (!id) return null;
  const m = asRecord(u.public_metrics);
  const username = asString(u.username);
  const posts = count(m.post_count) ?? count(m.tweet_count) ?? 0;
  return { id: `x:${id}`, handle: username ? `@${username}` : '', title: asString(u.name) || username, followers: count(m.followers_count), posts, recent: 0 };
}

/** An X account by username; null when X has none. */
export async function xByName(http: Http, token: string, username: string, now: number): Promise<PublicAccount | null> {
  const b = await xGet(http, token, `${X_API}/users/by/username/${encodeURIComponent(username)}?${new URLSearchParams({ 'user.fields': 'public_metrics' }).toString()}`, now);
  return parseXUser(b.data);
}

/** X accounts by id (without the `x:` prefix), 100 a call. */
export async function xByIds(http: Http, token: string, ids: string[], now: number): Promise<Map<string, PublicAccount>> {
  const out = new Map<string, PublicAccount>();
  for (let i = 0; i < ids.length; i += 100) {
    const q = new URLSearchParams({ ids: ids.slice(i, i + 100).join(','), 'user.fields': 'public_metrics' });
    const b = await xGet(http, token, `${X_API}/users?${q.toString()}`, now);
    for (const raw of Array.isArray(b.data) ? b.data : []) {
      const a = parseXUser(raw);
      if (a) out.set(a.id, a);
    }
  }
  return out;
}
