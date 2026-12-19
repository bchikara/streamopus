import { GRAPH, graph } from '../metaGraph';
import { asRecord, asString, isSocialError, type Http } from '../types';
import { insightValues, metaCount } from '../metrics/metaMetrics';
import type { Share } from '../../../models/AudienceSnapshot';
import type { AudienceRead } from './youtubeAudience';

/**
 * Instagram and Facebook Page audiences over the Graph API, with the Page
 * token Cue already holds (the 'analytics' connect purpose:
 * instagram_manage_insights for Instagram, read_insights for a Page; both
 * also need pages_read_engagement, part of publishing).
 *
 * Instagram (developers.facebook.com/docs/instagram-platform/api-reference/
 * instagram-user/insights, checked 2026-12):
 * - followers_count on the IG user;
 * - follower_demographics, period=lifetime, metric_type=total_value, one
 *   call per breakdown (age, gender, country, city); counts, turned into shares;
 * - online_followers, period=lifetime, last 7 days: followers online per
 *   hour, keyed "0".."23" for days ending at UTC-07:00 (OWNER-CONFIRM the
 *   offset on a real account), averaged and stored per UTC hour as a share
 *   of the busiest hour.
 * Facebook Page (graph-api/reference/insights, deprecated-metrics list):
 * - followers_count on the Page;
 * - page_follows_country and page_follows_city, period=day (the named
 *   replacements of page_fans_country / _city since 2025-11-15; OWNER-CONFIRM
 *   on a real Page). Meta gives no age, gender (page_fans_gender_age and
 *   page_follows_gender_age went in 2024) or online hours for Pages.
 *
 * Privacy floor: Meta gives none of this under 100 followers (Instagram) or
 * 100 people (Page demographics). Under 100 followers Cue does not ask at
 * all and the screen says why; a refusal of one breakdown (not a lost
 * sign-in, throttle or outage) is read as "not shared" and left empty, never
 * filled in.
 */

export const META_MIN_FOLLOWERS = 100;
const IG_AGE: Record<string, string> = { '13-17': 'age13-17', '18-24': 'age18-24', '25-34': 'age25-34', '35-44': 'age35-44', '45-54': 'age45-54', '55-64': 'age55-64', '65+': 'age65-' };
const IG_GENDER: Record<string, string> = { F: 'female', M: 'male', U: 'unknown' };
/** Hours of Instagram's day behind UTC (its periods end at UTC-07:00). */
const IG_HOUR_OFFSET = 7;
const TOP = 10;

const empty = (): Omit<AudienceRead, 'from' | 'to'> => ({ age: [], gender: [], country: [], device: [], city: [], hours: [] });

/** Counts as shares of their sum, largest first. */
export function sharesOf(counts: Map<string, number>): Share[] {
  const total = [...counts.values()].reduce((s, v) => s + v, 0);
  if (!total) return [];
  return [...counts.entries()].map(([key, v]) => ({ key, share: Math.round((v / total) * 10_000) / 10_000 })).sort((a, b) => b.share - a.share);
}

/** follower_demographics answer: data[0].total_value.breakdowns[0].results[{dimension_values:[k], value}]. */
export function breakdownCounts(body: unknown, rename: (k: string) => string = (k) => k): Map<string, number> {
  const out = new Map<string, number>();
  const data = asRecord(body).data;
  const first = asRecord(Array.isArray(data) ? data[0] : undefined);
  const breakdowns = asRecord(first.total_value).breakdowns;
  const results = asRecord(Array.isArray(breakdowns) ? breakdowns[0] : undefined).results;
  for (const raw of Array.isArray(results) ? results : []) {
    const r = asRecord(raw);
    const k = asString(Array.isArray(r.dimension_values) ? r.dimension_values[0] : undefined);
    const v = metaCount(r.value);
    if (k && v !== undefined) out.set(rename(k), (out.get(rename(k)) ?? 0) + v);
  }
  return out;
}

/** online_followers answer: data[0].values[{value: {"0": n, ...}}] averaged per UTC hour, as a share of the busiest. */
export function hoursOf(body: unknown, offset = IG_HOUR_OFFSET): Share[] {
  const data = asRecord(body).data;
  const values = asRecord(Array.isArray(data) ? data[0] : undefined).values;
  const sums = new Map<number, { total: number; days: number }>();
  for (const raw of Array.isArray(values) ? values : []) {
    for (const [h, v] of Object.entries(asRecord(asRecord(raw).value))) {
      const hour = Number(h);
      const n = metaCount(v);
      if (!Number.isInteger(hour) || hour < 0 || hour > 23 || n === undefined) continue;
      const utc = (hour + offset) % 24;
      const s = sums.get(utc) ?? { total: 0, days: 0 };
      sums.set(utc, { total: s.total + n, days: s.days + 1 });
    }
  }
  const avg = [...sums.entries()].map(([h, s]) => [h, s.total / s.days] as const);
  const peak = Math.max(0, ...avg.map(([, v]) => v));
  if (!peak) return [];
  return avg.sort((a, b) => a[0] - b[0]).map(([h, v]) => ({ key: String(h), share: Math.round((v / peak) * 1000) / 1000 }));
}

/** A breakdown Meta declined to give (too few people, metric not offered) is empty; a lost sign-in, throttle or outage is thrown. */
async function optional<T>(fn: () => Promise<T>, none: T): Promise<T> {
  try { return await fn(); } catch (error) {
    if (isSocialError(error) && error.kind === 'fatal') return none;
    throw error;
  }
}

async function followersOf(http: Http, token: string, id: string): Promise<number | undefined> {
  const r = await graph(http, `${GRAPH}/${encodeURIComponent(id)}?fields=followers_count`, { token });
  return metaCount(r.body.followers_count);
}

const window = (now: number) => ({ from: new Date(now - 7 * 86_400_000).toISOString().slice(0, 10), to: new Date(now).toISOString().slice(0, 10) });

export async function readInstagramAudience(http: Http, token: string, igId: string, now: number): Promise<AudienceRead> {
  const followers = await followersOf(http, token, igId);
  const base = { ...window(now), ...(followers !== undefined ? { followers } : {}) };
  if (followers === undefined || followers < META_MIN_FOLLOWERS) return { ...base, ...empty() };
  const demo = async (breakdown: string, rename?: (k: string) => string) => optional(async () => {
    const q = new URLSearchParams({ metric: 'follower_demographics', period: 'lifetime', metric_type: 'total_value', breakdown });
    return sharesOf(breakdownCounts((await graph(http, `${GRAPH}/${encodeURIComponent(igId)}/insights?${q.toString()}`, { token })).body, rename));
  }, [] as Share[]);
  const age = await demo('age', (k) => IG_AGE[k] ?? k);
  const gender = await demo('gender', (k) => IG_GENDER[k] ?? k);
  const country = (await demo('country')).slice(0, TOP);
  const city = (await demo('city')).slice(0, TOP);
  const hours = await optional(async () => {
    const q = new URLSearchParams({ metric: 'online_followers', period: 'lifetime', since: String(Math.floor((now - 7 * 86_400_000) / 1000)), until: String(Math.floor(now / 1000)) });
    return hoursOf((await graph(http, `${GRAPH}/${encodeURIComponent(igId)}/insights?${q.toString()}`, { token })).body);
  }, [] as Share[]);
  return { ...base, age, gender, country, city, hours, device: [] };
}

/** page_follows_country / _city: the last day's {key: count} object. */
function objectShares(v: unknown): Share[] {
  const counts = new Map<string, number>();
  for (const [k, n] of Object.entries(asRecord(v))) { const c = metaCount(n); if (k && c !== undefined) counts.set(k, c); }
  return sharesOf(counts).slice(0, TOP);
}

export async function readFacebookAudience(http: Http, token: string, pageId: string, now: number): Promise<AudienceRead> {
  const followers = await followersOf(http, token, pageId);
  const base = { ...window(now), ...(followers !== undefined ? { followers } : {}) };
  if (followers === undefined || followers < META_MIN_FOLLOWERS) return { ...base, ...empty() };
  const ins = await optional(async () => {
    const q = new URLSearchParams({ metric: 'page_follows_country,page_follows_city', period: 'day' });
    return insightValues((await graph(http, `${GRAPH}/${encodeURIComponent(pageId)}/insights?${q.toString()}`, { token })).body);
  }, new Map<string, unknown>());
  return { ...base, ...empty(), country: objectShares(ins.get('page_follows_country')), city: objectShares(ins.get('page_follows_city')) };
}
