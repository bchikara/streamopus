import type { MetricValues } from '../../../models/PostMetrics';

/**
 * Content performance (ana-content-performance), the pure part: one row per
 * published post or clip, rollups per platform and per show, the top list,
 * "what worked" (length, hook, topic, posting time) and the CSV. Pure;
 * services/social/metrics/performance.ts loads the rows,
 * __checks__/performance-math.check.ts pins it.
 *
 * "What worked" compares like with like: every post is scored as its views
 * (impressions where a platform gives no views) over the median of its own
 * platform in the range ("lift"), so a TikTok hit and a LinkedIn post are
 * never added together. A group (say "30-60 s clips") is named only with
 * MIN_GROUP posts and a median lift of at least WIN_LIFT, and only when the
 * range holds MIN_POSTS posts with a number. YouTube Studio's "what's
 * working" cards and Metricool's best-time view say the same kind of thing.
 */

export type Dimension = 'length' | 'hook' | 'topic' | 'time';
export const MIN_POSTS = 6;
export const MIN_GROUP = 2;
export const WIN_LIFT = 1.15;

export interface PerfRow {
  id: string;
  platform: string;
  title: string;
  url?: string;
  publishedAt: string;
  kind: 'export' | 'clip';
  show: string;
  showId?: string;
  accountName: string;
  /** Clip length in seconds (clips only). */
  lengthSec?: number;
  hook?: string;
  topic?: string;
  /** Gains inside the range; a metric the platform does not give is absent, never 0. */
  values: MetricValues;
  /** avgViewSec over the clip length, 0..1, when both are known. */
  retention?: number;
  partial: boolean;
  /** Local hour 0..23 and weekday 0..6 (Sunday 0) of posting, in the workspace's posting time zone. */
  hour: number;
  weekday: number;
}

export const headline = (v: MetricValues): number | undefined => v.views ?? v.impressions;

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  if (!s.length) return 0;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export const ROLLUP_KEYS = ['views', 'impressions', 'watchMinutes', 'likes', 'comments', 'shares', 'clicks'] as const;
type RollupKey = (typeof ROLLUP_KEYS)[number];
export interface Rollup { key: string; label: string; posts: number; totals: Partial<Record<RollupKey, number>>; avgRetention: number | null }

function roll(key: string, label: string, rows: PerfRow[]): Rollup {
  const totals: Partial<Record<RollupKey, number>> = {};
  for (const r of rows) for (const k of ROLLUP_KEYS) if (typeof r.values[k] === 'number') totals[k] = (totals[k] ?? 0) + (r.values[k] as number);
  const ret = rows.map((r) => r.retention).filter((x): x is number => typeof x === 'number');
  return { key, label, posts: rows.length, totals, avgRetention: ret.length ? Math.round((ret.reduce((a, b) => a + b, 0) / ret.length) * 100) / 100 : null };
}

function groupBy(rows: PerfRow[], keyOf: (r: PerfRow) => string | undefined): Map<string, PerfRow[]> {
  const out = new Map<string, PerfRow[]>();
  for (const r of rows) {
    const k = keyOf(r);
    if (k) out.set(k, [...(out.get(k) ?? []), r]);
  }
  return out;
}

export function byPlatform(rows: PerfRow[], names: Record<string, string>): Rollup[] {
  return [...groupBy(rows, (r) => r.platform)].map(([k, rs]) => roll(k, names[k] ?? k, rs)).sort((a, b) => b.posts - a.posts);
}

export function byShow(rows: PerfRow[]): Rollup[] {
  return [...groupBy(rows, (r) => r.showId ?? r.show)].map(([k, rs]) => roll(k, rs[0].show, rs)).sort((a, b) => (headlineOf(b) - headlineOf(a)) || b.posts - a.posts);
}
const headlineOf = (r: Rollup): number => r.totals.views ?? r.totals.impressions ?? 0;

/** Ranked by views (impressions where the platform has none); posts with no number last. */
export function topContent(rows: PerfRow[], n = 10): PerfRow[] {
  return [...rows].filter((r) => headline(r.values) !== undefined).sort((a, b) => (headline(b.values) ?? 0) - (headline(a.values) ?? 0)).slice(0, n);
}

export const lengthBucket = (sec: number | undefined): string | undefined =>
  sec === undefined ? undefined : sec < 30 ? 'under 30 s' : sec < 60 ? '30-60 s' : sec < 90 ? '60-90 s' : '90 s or longer';

/** The kind of opening line: a question, a number, talking to "you", or a plain statement. */
export function hookKind(hook: string | undefined): string | undefined {
  const h = (hook ?? '').trim();
  if (!h) return undefined;
  if (/\?\s*$/.test(h) || /^(what|why|how|who|when|where|is|are|do|does|did|can|could|would|should|have|has)\b/i.test(h)) return 'a question';
  if (/\d/.test(h)) return 'a number';
  if (/\byou(r|'re)?\b/i.test(h)) return 'talking to "you"';
  return 'a statement';
}

export const dayPart = (hour: number): string => (hour >= 5 && hour < 12 ? 'morning' : hour >= 12 && hour < 17 ? 'afternoon' : hour >= 17 && hour < 22 ? 'evening' : 'night');

const KEYS: Record<Dimension, (r: PerfRow) => string | undefined> = {
  length: (r) => lengthBucket(r.lengthSec),
  hook: (r) => hookKind(r.hook),
  topic: (r) => r.topic,
  time: (r) => dayPart(r.hour),
};

export interface WorkedSignal { dimension: Dimension; group: string; lift: number; posts: number }
export interface WhatWorked { enough: boolean; posts: number; needed: number; signals: WorkedSignal[]; lines: string[] }

/** Each post's views over its platform's median in the range. */
export function lifts(rows: PerfRow[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const [, rs] of groupBy(rows.filter((r) => headline(r.values) !== undefined), (r) => r.platform)) {
    const m = median(rs.map((r) => headline(r.values) as number));
    for (const r of rs) out.set(r.id, m > 0 ? (headline(r.values) as number) / m : 1);
  }
  return out;
}

function sentence(s: WorkedSignal): string {
  const x = `${s.lift.toFixed(1)}x your usual views`;
  if (s.dimension === 'length') return `Clips ${s.group} long got ${x} (${s.posts} posts).`;
  if (s.dimension === 'hook') return `Openings with ${s.group} got ${x} (${s.posts} posts).`;
  if (s.dimension === 'topic') return `Moments tagged "${s.group}" got ${x} (${s.posts} posts).`;
  return `Posts that went out in the ${s.group} got ${x} (${s.posts} posts).`;
}

export function whatWorked(rows: PerfRow[]): WhatWorked {
  const l = lifts(rows);
  const scored = rows.filter((r) => l.has(r.id));
  if (scored.length < MIN_POSTS) return { enough: false, posts: scored.length, needed: MIN_POSTS, signals: [], lines: [] };
  const signals: WorkedSignal[] = [];
  for (const dim of Object.keys(KEYS) as Dimension[]) {
    const groups = [...groupBy(scored, KEYS[dim])].filter(([, rs]) => rs.length >= MIN_GROUP);
    if (groups.length < 2) continue;
    const ranked = groups.map(([g, rs]) => ({ dimension: dim, group: g, posts: rs.length, lift: Math.round(median(rs.map((r) => l.get(r.id) as number)) * 100) / 100 }))
      .sort((a, b) => b.lift - a.lift);
    if (ranked[0].lift >= WIN_LIFT) signals.push(ranked[0]);
  }
  return { enough: true, posts: scored.length, needed: MIN_POSTS, signals, lines: signals.map(sentence) };
}

const CSV_HEAD = ['published_at', 'platform', 'account', 'show', 'title', 'kind', 'length_sec', 'views', 'impressions', 'watch_minutes', 'avg_view_sec', 'retention', 'likes', 'comments', 'shares', 'clicks', 'partial', 'url'];

/** A cell that a spreadsheet will never run as a formula (OWASP CSV injection). */
export function csvCell(v: unknown): string {
  if (v === undefined || v === null) return '';
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function performanceCsv(rows: PerfRow[]): string {
  const lines = rows.map((r) => [
    r.publishedAt, r.platform, r.accountName, r.show, r.title, r.kind, r.lengthSec, r.values.views, r.values.impressions, r.values.watchMinutes,
    r.values.avgViewSec, r.retention, r.values.likes, r.values.comments, r.values.shares, r.values.clicks, r.partial ? 'yes' : 'no', r.url,
  ].map(csvCell).join(','));
  return `${[CSV_HEAD.join(','), ...lines].join('\r\n')}\r\n`;
}
