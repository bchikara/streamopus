/**
 * Words and numbers for the results screens (pure, pinned by
 * __checks__/insights-format.check.mjs). Numbers are compact (1.2K, 3.4M),
 * durations as m:ss, and a metric a platform does not give says so in
 * words instead of showing 0.
 */

export type MetricKey = 'views' | 'watchMinutes' | 'avgViewSec' | 'likes' | 'comments' | 'shares' | 'subscribersGained';
export type MetricState = 'available' | 'needs-reconnect' | 'not-given';

export const METRIC_LABEL: Record<MetricKey, string> = {
  views: 'Views', watchMinutes: 'Watch time', avgViewSec: 'Avg. view', likes: 'Likes', comments: 'Comments', shares: 'Shares', subscribersGained: 'Subscribers gained',
};

/** The tiles shown per platform, in order. */
export const TILE_ORDER: MetricKey[] = ['views', 'watchMinutes', 'avgViewSec', 'likes', 'comments', 'shares', 'subscribersGained'];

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
