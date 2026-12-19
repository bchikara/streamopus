import { onReset, reply, type Req } from './fakeState';

/**
 * Fake Meta audience and public account numbers (SOCIAL_STUB only), next to
 * the publishing fake (fakeMeta.ts calls `metaData` first for GETs):
 * - followers_count on the stub Instagram account and Page (default 1520;
 *   `setStubMetaFollowers` sets it, e.g. under 100 to see the privacy floor);
 * - IG follower_demographics per breakdown (age, gender, country, city) and
 *   online_followers for 7 days; Page page_follows_country / _city;
 * - business_discovery.username(name): any well-formed name is a Business
 *   account, except names containing "missing" (code 110, as Meta answers for
 *   a personal or unknown account). Each read grows its followers, so a few
 *   daily reads draw a trend.
 */

const DEFAULT_FOLLOWERS = 1520;
let followers = DEFAULT_FOLLOWERS;
const reads = new Map<string, number>();
onReset(() => { followers = DEFAULT_FOLLOWERS; reads.clear(); });

/** Followers of the stub Instagram account and Page (tests of the 100-follower floor). */
export function setStubMetaFollowers(n: number): void { followers = n; }

function hash(s: string): number {
  let h = 11;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
}

const DEMO: Record<string, Array<[string, number]>> = {
  age: [['18-24', 310], ['25-34', 540], ['35-44', 260], ['45-54', 120], ['13-17', 40], ['55-64', 50], ['65+', 20]],
  gender: [['F', 720], ['M', 590], ['U', 30]],
  country: [['US', 600], ['GB', 210], ['IN', 180], ['CA', 120], ['AU', 90]],
  city: [['London, England', 150], ['New York, New York', 140], ['Los Angeles, California', 90], ['Toronto, Ontario', 70]],
};

function demographics(breakdown: string): Response {
  const rows = DEMO[breakdown] ?? [];
  return reply(200, { data: [{ name: 'follower_demographics', period: 'lifetime', total_value: { breakdowns: [{ dimension_keys: [breakdown], results: rows.map(([k, v]) => ({ dimension_values: [k], value: v })) }] }, id: 'stub/insights/follower_demographics/lifetime' }] });
}

function onlineFollowers(): Response {
  const day = (d: number) => ({ value: Object.fromEntries(Array.from({ length: 24 }, (_, h) => [String(h), 100 + d * 3 + (h >= 11 && h <= 13 ? 400 : h >= 18 && h <= 20 ? 520 : 60)])), end_time: new Date(Date.now() - d * 86_400_000).toISOString() });
  return reply(200, { data: [{ name: 'online_followers', period: 'lifetime', values: Array.from({ length: 7 }, (_, d) => day(d)) }] });
}

function pageFollows(): Response {
  const end = new Date().toISOString();
  return reply(200, { data: [
    { name: 'page_follows_country', period: 'day', values: [{ value: { US: 700, MX: 220, GB: 140 }, end_time: end }] },
    { name: 'page_follows_city', period: 'day', values: [{ value: { 'Mexico City, Mexico': 120, 'Chicago, Illinois': 90 }, end_time: end }] },
  ] });
}

/** business_discovery.username(name){...}: a Business/Creator account's public numbers and latest media. */
function discovery(ids: { igId: string; igUsername: string }, fields: string): Response {
  const igId = ids.igId;
  const name = /business_discovery\.username\(([^)]*)\)/.exec(fields)?.[1] ?? '';
  if (!/^[A-Za-z0-9._]{1,30}$/.test(name) || /missing/i.test(name)) {
    return reply(400, { error: { message: 'Invalid user id', type: 'OAuthException', code: 110, fbtrace_id: 'stub-trace' } });
  }
  if (name.toLowerCase() === ids.igUsername) return reply(200, { id: igId, business_discovery: { id: igId, username: name, name: 'Stub Instagram account', followers_count: followers, media_count: 12, media: { data: [] } } });
  const n = (reads.get(name) ?? 0) + 1;
  reads.set(name, n);
  const base = (hash(name) % 50_000) + 5_000;
  const media = Array.from({ length: 10 }, (_, k) => ({ id: `179${hash(name + k)}`, like_count: 200 + (hash(name + k) % 300) + n * 5, comments_count: 20 + k, timestamp: new Date(Date.now() - k * 5 * 86_400_000).toISOString() }));
  return reply(200, { id: igId, business_discovery: { id: `1784${String(hash(name)).padStart(11, '0')}`, username: name, name: `Stub ${name}`, followers_count: base + n * 120, media_count: 80 + n, media: { data: media } } });
}

/** Answers the audience and public-number reads; null = not one of them (the publishing fake answers). */
export function metaData(req: Req, parts: string[], ids: { igId: string; igUsername: string; pageId: string }): Response | null {
  const [id, edge] = parts;
  const q = req.url.searchParams;
  const fields = q.get('fields') ?? '';
  if (!edge && fields.includes('business_discovery') && id === ids.igId) return discovery(ids, fields);
  if (!edge && fields.startsWith('id,username,name,followers_count') && id === ids.igId) {
    const media = Array.from({ length: 6 }, (_, k) => ({ id: `178own${k}`, like_count: 90 + k * 10, comments_count: 4, timestamp: new Date(Date.now() - k * 6 * 86_400_000).toISOString() }));
    const n = (reads.get(' own') ?? 0) + 1;
    reads.set(' own', n);
    return reply(200, { id, username: ids.igUsername, name: 'Stub Instagram account', followers_count: followers + n * 10, media_count: 12, media: { data: media } });
  }
  if (!edge && fields === 'followers_count' && (id === ids.igId || id === ids.pageId)) return reply(200, { id, followers_count: followers });
  if (edge !== 'insights') return null;
  const metric = q.get('metric') ?? '';
  if (id === ids.igId && metric === 'follower_demographics') return demographics(q.get('breakdown') ?? '');
  if (id === ids.igId && metric === 'online_followers') return onlineFollowers();
  if (id === ids.pageId && metric.startsWith('page_follows')) return pageFollows();
  return null;
}
