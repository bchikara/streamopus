/**
 * Words and numbers for the results screens (pure, pinned by
 * __checks__/insights-format.check.mjs). Numbers are compact (1.2K, 3.4M),
 * durations as m:ss, and a metric a platform does not give says so in
 * words instead of showing 0.
 */

export type MetricKey = 'views' | 'impressions' | 'reach' | 'watchMinutes' | 'avgViewSec' | 'likes' | 'comments' | 'shares' | 'saves' | 'clicks' | 'subscribersGained';
export type MetricState = 'available' | 'needs-reconnect' | 'not-given';

export const METRIC_LABEL: Record<MetricKey, string> = {
  views: 'Views', impressions: 'Impressions', reach: 'Reach', watchMinutes: 'Watch time', avgViewSec: 'Avg. view', likes: 'Likes',
  comments: 'Comments', shares: 'Shares', saves: 'Saves', clicks: 'Clicks', subscribersGained: 'Subscribers gained',
};

/** The tiles shown per platform, in order. */
export const TILE_ORDER: MetricKey[] = ['views', 'impressions', 'reach', 'watchMinutes', 'avgViewSec', 'likes', 'comments', 'shares', 'saves', 'clicks', 'subscribersGained'];

/** The metric a post is ranked and shown by: views, or impressions where the platform gives no views (LinkedIn). */
export function headlineKey(v: Partial<Record<MetricKey, number>>): 'views' | 'impressions' {
  return v.views === undefined && v.impressions !== undefined ? 'impressions' : 'views';
}

/** "a, b and c" */
export function andList(items: string[]): string {
  return items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items[0] ?? '';
}

/** One quiet line for the metrics a platform does not give at all (instead of a tile each): "LinkedIn does not give views, watch time and saves." */
export function notGivenLine(platformName: string, states: Record<MetricKey, MetricState>): string {
  const keys = TILE_ORDER.filter((k) => states[k] === 'not-given');
  return keys.length ? `${platformName} does not give ${andList(keys.map((k) => METRIC_LABEL[k].toLowerCase()))}.` : '';
}

/** What "Allow results" unlocks, in words: every metric, or the ones that wait for the permission. */
export function allowLine(states: Record<MetricKey, MetricState>): string {
  const need = TILE_ORDER.filter((k) => states[k] === 'needs-reconnect');
  const given = TILE_ORDER.filter((k) => states[k] !== 'not-given');
  if (!need.length || need.length === given.length) return 'Cue needs one more permission to read results.';
  const words = andList(need.map((k) => METRIC_LABEL[k].toLowerCase()));
  return `${words.charAt(0).toUpperCase()}${words.slice(1)} need${need.length === 1 ? 's' : ''} one more permission.`;
}

/** 950 -> "950", 1234 -> "1.2K", 1_250_000 -> "1.3M". */
export function compact(n: number): string {
  const a = Math.abs(n);
  if (a < 1000) return String(Math.round(n));
  const [d, s] = a < 1e6 ? [1e3, 'K'] : a < 1e9 ? [1e6, 'M'] : [1e9, 'B'];
  const v = n / d;
  return `${v >= 100 ? Math.round(v) : Math.round(v * 10) / 10}${s}`;
}

/** Seconds -> "m:ss" (or "h:mm:ss"). */
export function clock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** Minutes of watch time -> "42 min", "3.5 h", "1.2K h". */
export function watchTime(min: number): string {
  if (min < 60) return `${Math.round(min)} min`;
  const h = min / 60;
  return h < 100 ? `${Math.round(h * 10) / 10} h` : `${compact(h)} h`;
}

export function metricValue(key: MetricKey, v: number | null | undefined): string {
  if (v === null || v === undefined) return '–';
  if (key === 'avgViewSec') return clock(v);
  if (key === 'watchMinutes') return watchTime(v);
  return compact(v);
}

/** What a tile says when it has no number. */
export function stateLine(state: MetricState, platformName: string): string {
  if (state === 'not-given') return `${platformName} does not give this`;
  if (state === 'needs-reconnect') return 'Allow results to see this';
  return 'No reading yet';
}

/** "Read 5 min ago" / "Read 3 h ago" / "Not read yet". */
export function readAgo(iso: string | null | undefined, now: number): string {
  if (!iso) return 'Not read yet';
  const min = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (min < 1) return 'Read just now';
  if (min < 60) return `Read ${min} min ago`;
  const h = Math.round(min / 60);
  return h < 48 ? `Read ${h} h ago` : `Read ${Math.round(h / 24)} days ago`;
}

/** The UTC day `days` before `to` (inclusive range of `days` days ending on `to`). */
export function rangeStart(to: string, days: number): string {
  return new Date(Date.parse(`${to}T00:00:00Z`) - (days - 1) * 86_400_000).toISOString().slice(0, 10);
}

export const todayUtc = (now: number): string => new Date(now).toISOString().slice(0, 10);

/** "Nov 3" for a UTC day. */
export function shortDay(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** Nice axis ticks: 0 and up to 4 round steps covering `max`. */
export function niceTicks(max: number): number[] {
  if (!(max > 0)) return [0];
  const raw = max / 4;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? 10 * p;
  const out: number[] = [];
  for (let v = 0; v < max + step && out.length < 6; v += step) out.push(v);
  return out;
}

/** The recording rollup sentence: "6 clips and 1 video earned 12K YouTube views and 40K TikTok views." */
export function rollupSentence(rows: Array<{ platformName: string; posts: number; clips: number; views?: number }>): string {
  if (!rows.length) return 'Nothing from this recording has been published yet.';
  const clips = rows.reduce((a, r) => a + r.clips, 0);
  const others = rows.reduce((a, r) => a + r.posts - r.clips, 0);
  const what = [clips ? `${clips} clip${clips === 1 ? '' : 's'}` : '', others ? `${others} video${others === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ');
  const earned = rows.filter((r) => r.views !== undefined).map((r) => `${compact(r.views as number)} ${r.platformName} views`);
  return earned.length ? `${what} earned ${earned.join(' and ')}.` : `${what} posted; no results read yet.`;
}
