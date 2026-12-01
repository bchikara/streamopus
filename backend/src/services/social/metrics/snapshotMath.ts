import type { MetricValues } from '../../../models/PostMetrics';
import type { MetricKey } from './types';

/**
 * The maths behind the results screen, pure so the checks pin it.
 *
 * Snapshots hold lifetime totals as read on a UTC day. What a post earned in
 * a range is the total at the end of the range minus the total before it.
 * When Cue has no reading from before the range for a post published
 * earlier (it was posted before results existed, or a fetch was missed),
 * counting starts at its first reading inside the range and the result says
 * so (`partial`, `since`) instead of crediting the whole lifetime to the
 * range. Daily gains between two readings a few days apart are shared out
 * evenly over those days (labelled on the screen). Platforms sometimes
 * lower a count (removed spam views); a drop never shows as a negative gain.
 */

export const ADDITIVE: readonly MetricKey[] = ['views', 'impressions', 'reach', 'watchMinutes', 'likes', 'comments', 'shares', 'saves', 'clicks', 'subscribersGained'];

export interface Snap { day: string; values: MetricValues }

const DAY_MS = 86_400_000;
export const utcDay = (t: number): string => new Date(t).toISOString().slice(0, 10);
const dayMs = (d: string): number => Date.parse(`${d}T00:00:00Z`);
export const addDays = (d: string, n: number): string => utcDay(dayMs(d) + n * DAY_MS);
export const daysBetween = (a: string, b: string): number => Math.round((dayMs(b) - dayMs(a)) / DAY_MS);

/** Every day from `from` to `to`, inclusive. */
export function dayList(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 800; d = addDays(d, 1)) out.push(d);
  return out;
}

const H = 3_600_000;

/** How long until a post's next reading: often while it is new, rarely once it is old. */
export function nextFetchDelay(ageMs: number): number {
  if (ageMs < 2 * 24 * H) return H;
  if (ageMs < 7 * 24 * H) return 6 * H;
  if (ageMs < 30 * 24 * H) return 24 * H;
  if (ageMs < 90 * 24 * H) return 72 * H;
  return 7 * 24 * H;
}

/** After `failures` failed readings in a row: 15 min, 30, 60... at most a day. */
export const failureDelay = (failures: number): number => Math.min(24 * H, 15 * 60_000 * 2 ** Math.max(0, failures - 1));

const sorted = (snaps: Snap[]): Snap[] => [...snaps].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));

function minus(a: MetricValues, b: MetricValues | null): MetricValues {
  const out: MetricValues = {};
  for (const k of ADDITIVE) {
    const x = a[k];
    if (x === undefined) continue;
    out[k] = Math.max(0, x - (b?.[k] ?? 0));
  }
  return out;
}

export interface RangeGain { values: MetricValues; partial: boolean; since?: string }

/** What a post earned from `from` to `to` (UTC days, inclusive). */
export function rangeGain(snaps: Snap[], from: string, to: string, publishedDay: string): RangeGain {
  const s = sorted(snaps);
  const end = [...s].reverse().find((x) => x.day <= to);
  if (!end || end.day < from) {
    // Nothing read inside the range: no gain known (a reading before it says nothing about the range).
    return { values: {}, partial: false };
  }
  const before = [...s].reverse().find((x) => x.day < from) ?? null;
  if (before) {
    const missing = ADDITIVE.some((k) => end.values[k] !== undefined && before.values[k] === undefined);
    return { values: minus(end.values, before.values), partial: missing };
  }
  const first = s[0];
  // Published inside the range, or read from its first day or so: counting from zero is right.
  if (publishedDay >= from || daysBetween(publishedDay, first.day) <= 1) return { values: minus(end.values, null), partial: false };
  return { values: minus(end.values, first.values), partial: true, since: first.day };
}

/** Gains per day (keyed by UTC day) worked out from consecutive readings. */
export function dailyGains(snaps: Snap[], publishedDay: string): Map<string, MetricValues> {
  const out = new Map<string, MetricValues>();
  const add = (day: string, v: MetricValues, share: number): void => {
    const cur = out.get(day) ?? {};
    for (const k of ADDITIVE) if (v[k] !== undefined) cur[k] = (cur[k] ?? 0) + (v[k] as number) * share;
    out.set(day, cur);
  };
  let prev: Snap | null = null;
  for (const cur of sorted(snaps)) {
    if (prev) {
      const gap = Math.max(1, daysBetween(prev.day, cur.day));
      const d = minus(cur.values, prev.values);
      for (let i = 1; i <= gap; i++) add(addDays(prev.day, i), d, 1 / gap);
    } else if (daysBetween(publishedDay, cur.day) <= 1) {
      const span = Math.max(0, daysBetween(publishedDay, cur.day)) + 1;
      for (let i = 0; i < span; i++) add(addDays(cur.day, -i), cur.values, 1 / span);
    }
    prev = cur;
  }
  return out;
}

/** The latest reading on or before `day`. */
export function valueAt(snaps: Snap[], day: string): MetricValues | null {
  return [...sorted(snaps)].reverse().find((x) => x.day <= day)?.values ?? null;
}

/** The first reading at least `days` days after publishing (the "a week in" numbers). */
export function milestone(snaps: Snap[], publishedDay: string, days: number): Snap | null {
  return sorted(snaps).find((x) => daysBetween(publishedDay, x.day) >= days) ?? null;
}

/** Adds gains of the same platform (never across platforms). */
export function sumValues(list: MetricValues[]): MetricValues {
  const out: MetricValues = {};
  for (const v of list) for (const k of ADDITIVE) if (v[k] !== undefined) out[k] = (out[k] ?? 0) + (v[k] as number);
  return out;
}

/** Average view duration across posts, weighted by each post's views (null with no views). */
export function weightedAvgViewSec(items: Array<{ avgViewSec?: number; views?: number }>): number | null {
  let w = 0;
  let total = 0;
  for (const it of items) {
    if (it.avgViewSec === undefined || !it.views) continue;
    w += it.views;
    total += it.avgViewSec * it.views;
  }
  return w ? total / w : null;
}

/** Ranks with ties sharing their average rank (1-based). */
export function ranks(xs: number[]): number[] {
  const idx = xs.map((x, i) => ({ x, i })).sort((a, b) => a.x - b.x);
  const out = new Array<number>(xs.length);
  for (let i = 0; i < idx.length;) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1].x === idx[i].x) j++;
    const r = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) out[idx[k].i] = r;
    i = j + 1;
  }
  return out;
}

/** Spearman's rank correlation (Pearson on ranks); null under 3 pairs or when either side is flat. */
export function spearman(xs: number[], ys: number[]): number | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return null;
  const rx = ranks(xs.slice(0, n));
  const ry = ranks(ys.slice(0, n));
  const mean = (n + 1) / 2;
  let sxy = 0; let sxx = 0; let syy = 0;
  for (let i = 0; i < n; i++) {
    const a = rx[i] - mean; const b = ry[i] - mean;
    sxy += a * b; sxx += a * a; syy += b * b;
  }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : null;
}

/** The plain sentence for a correlation, with the minimum number of clips before it claims anything. */
export const MIN_CLIPS_FOR_VERDICT = 8;
export function verdict(rho: number | null, n: number): string {
  if (n < MIN_CLIPS_FOR_VERDICT || rho === null) return `Not enough yet: ${n} of ${MIN_CLIPS_FOR_VERDICT} clips have a week of results.`;
  if (rho >= 0.5) return 'Higher-scored moments clearly got more views.';
  if (rho >= 0.2) return 'Higher-scored moments tended to get more views, loosely.';
  if (rho > -0.2) return 'So far the moment score does not predict views.';
  return 'Lower-scored moments got more views: the score is pointing the wrong way.';
}
