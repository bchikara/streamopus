import { asRecord, asString, jsonOf, SocialError, type Http } from '../types';
import { youtubeFailure } from '../youtubeApi';
import { YT_ANALYTICS } from '../metrics/youtubeMetrics';
import type { Share } from '../../../models/AudienceSnapshot';

/**
 * A channel's audience over the YouTube Analytics API v2 (yt-analytics.readonly,
 * the "analytics" connect purpose; its own Google quota, not Data API units).
 * Three channel reports for the last 28 days ending two days ago (Google's
 * data lags): ageGroup x gender as viewerPercentage, country by views (top
 * 50), deviceType by views. Shares are 0..1. YouTube leaves out groups too
 * small to share, so the lists can be short or empty: that is said on the
 * screen, never filled in.
 */

export interface AudienceRead { from: string; to: string; age: Share[]; gender: Share[]; country: Share[]; device: Share[]; city: Share[]; hours: Share[]; followers?: number; views?: number }

const day = (t: number): string => new Date(t).toISOString().slice(0, 10);
const num = (v: unknown): number => (typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN);

async function report(http: Http, token: string, params: Record<string, string>): Promise<{ heads: string[]; rows: unknown[][] }> {
  const q = new URLSearchParams({ ids: 'channel==MINE', ...params });
  let status = 0;
  let body: unknown;
  try {
    const res = await http(`${YT_ANALYTICS}?${q.toString()}`, { headers: { authorization: `Bearer ${token}` } });
    status = res.status;
    body = await jsonOf(res);
  } catch {
    throw new SocialError('transient', 'YouTube did not answer. Cue will try again.');
  }
  if (status !== 200) throw youtubeFailure(status, body);
  const b = asRecord(body);
  const heads = (Array.isArray(b.columnHeaders) ? b.columnHeaders : []).map((h) => asString(asRecord(h).name));
  const rows = (Array.isArray(b.rows) ? b.rows : []).filter((r): r is unknown[] => Array.isArray(r));
  return { heads, rows };
}

/** Sums `metric` per `dim` value; shares over the given total (or the sum). */
function sharesBy(r: { heads: string[]; rows: unknown[][] }, dim: string, metric: string, over?: number): Share[] {
  const d = r.heads.indexOf(dim);
  const m = r.heads.indexOf(metric);
  if (d < 0 || m < 0) return [];
  const sums = new Map<string, number>();
  for (const row of r.rows) {
    const k = asString(row[d]);
    const v = num(row[m]);
    if (k && Number.isFinite(v) && v >= 0) sums.set(k, (sums.get(k) ?? 0) + v);
  }
  const total = over ?? [...sums.values()].reduce((s, v) => s + v, 0);
  if (!total) return [];
  return [...sums.entries()].map(([key, v]) => ({ key, share: Math.round((v / total) * 10_000) / 10_000 })).sort((a, b) => b.share - a.share);
}

/** The three reports; `call` counts each one in the Analytics ledger. */
export async function readYoutubeAudience(http: Http, token: string, now: number, call: () => Promise<void>): Promise<AudienceRead> {
  const end = now - 2 * 86_400_000;
  const window = { startDate: day(end - 27 * 86_400_000), endDate: day(end) };
  const ageGender = await report(http, token, { ...window, dimensions: 'ageGroup,gender', metrics: 'viewerPercentage' });
  await call();
  const country = await report(http, token, { ...window, dimensions: 'country', metrics: 'views', sort: '-views', maxResults: '50' });
  await call();
  const device = await report(http, token, { ...window, dimensions: 'deviceType', metrics: 'views', sort: '-views' });
  await call();
  const views = sharesBy(device, 'deviceType', 'views').length ? device.rows.reduce((s, r) => s + (num(r[device.heads.indexOf('views')]) || 0), 0) : undefined;
  return {
    from: window.startDate, to: window.endDate,
    age: sharesBy(ageGender, 'ageGroup', 'viewerPercentage', 100), gender: sharesBy(ageGender, 'gender', 'viewerPercentage', 100),
    country: sharesBy(country, 'country', 'views').slice(0, 10), device: sharesBy(device, 'deviceType', 'views'), city: [], hours: [],
    ...(views !== undefined ? { views } : {}),
  };
}
