/**
 * Best times to post, per platform (social-best-time). Pure; services/social/bestTimes.ts
 * feeds it the workspace's own published posts with their latest results (the post results
 * ingest, services/social/metrics), utils/__checks__/best-time.check.ts pins it.
 *
 * Pattern: Metricool's and Later's "best time to post" (a weekly grid of the account's own
 * results), with Buffer's honesty: until there is enough of your own data, say so and show
 * typical times for the platform, clearly labelled as general guidance, never as yours.
 *
 * Method: every post is scored within its platform (percentile of its reach: views, else
 * impressions, else likes + comments + shares), so a big week on one platform does not
 * drown another. Posts are grouped by weekday and hour in the workspace's time zone; a
 * slot counts with 2+ posts; the score is the slot's mean percentile shrunk towards 0.5 by
 * n/(n+3). Own times need MIN_POSTS posts with results on that platform.
 */

export const BEST_TIME_PLATFORMS = ['youtube', 'tiktok', 'instagram', 'facebook', 'linkedin', 'x'] as const;
export type BestTimePlatform = (typeof BEST_TIME_PLATFORMS)[number];
export const isBestTimePlatform = (v: unknown): v is BestTimePlatform => typeof v === 'string' && (BEST_TIME_PLATFORMS as readonly string[]).includes(v);

export const MIN_POSTS = 8;
const MIN_PER_SLOT = 2;
const SHRINK = 3;
const TOP = 3;

/** Monday 0 ... Sunday 6, hour 0-23, in the workspace's zone. */
export interface Slot { day: number; hour: number }
export interface ScoredSlot extends Slot { score: number; posts: number }
export interface PlatformBest {
  platform: BestTimePlatform;
  /** 'yours': from this workspace's own results; 'typical': general guidance until there is enough. */
  source: 'yours' | 'typical';
  /** Posts with results on this platform (so the screen can say "3 of 8 needed"). */
  posts: number;
  slots: ScoredSlot[];
}
export interface PostSample { platform: string; publishedAt: Date; latest?: Record<string, number> | null }

/**
 * Typical times, from published platform-wide studies (Sprout Social, Hootsuite and Buffer
 * 2024-2025 best-time reports), rounded to the hour, local time of the audience. General
 * guidance only: the screen labels them "Typical for <platform>".
 */
export const TYPICAL: Record<BestTimePlatform, Slot[]> = {
  youtube: [{ day: 4, hour: 15 }, { day: 5, hour: 10 }, { day: 3, hour: 15 }],
  tiktok: [{ day: 1, hour: 19 }, { day: 3, hour: 19 }, { day: 4, hour: 17 }],
  instagram: [{ day: 0, hour: 11 }, { day: 2, hour: 11 }, { day: 4, hour: 10 }],
  facebook: [{ day: 2, hour: 13 }, { day: 1, hour: 10 }, { day: 3, hour: 13 }],
  linkedin: [{ day: 1, hour: 9 }, { day: 2, hour: 9 }, { day: 3, hour: 9 }],
  x: [{ day: 2, hour: 9 }, { day: 1, hour: 12 }, { day: 3, hour: 9 }],
};

/** One number for how far a post reached, or null when the platform gave nothing usable. */
export function reachOf(latest: Record<string, number> | null | undefined): number | null {
  if (!latest) return null;
  const n = (k: string) => (typeof latest[k] === 'number' && Number.isFinite(latest[k]) && latest[k] >= 0 ? latest[k] : null);
  const views = n('views') ?? n('impressions') ?? n('reach');
  if (views !== null) return views;
  const engaged = [n('likes'), n('comments'), n('shares')].filter((x): x is number => x !== null);
  return engaged.length ? engaged.reduce((a, b) => a + b, 0) : null;
}

/** Percentile (0-1) of each value among all of them; ties share the mean rank. */
export function percentiles(values: number[]): number[] {
  if (values.length < 2) return values.map(() => 0.5);
  const sorted = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const out = new Array<number>(values.length);
  for (let k = 0; k < sorted.length;) {
    let j = k;
    while (j + 1 < sorted.length && sorted[j + 1].v === sorted[k].v) j++;
    const rank = (k + j) / 2 / (values.length - 1);
    for (let m = k; m <= j; m++) out[sorted[m].i] = rank;
    k = j + 1;
  }
  return out;
}

/** Weekday (Monday 0) and hour of `at` in `tz`. */
export function slotOf(at: Date, tz: string): Slot {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: '2-digit', hourCycle: 'h23' }).formatToParts(at);
  const wd = parts.find((p) => p.type === 'weekday')?.value ?? 'Mon';
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? 0) % 24;
  return { day: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(wd), hour };
}

/** Best slots of one platform from its posts, or the typical ones when there are not enough. */
export function bestForPlatform(platform: BestTimePlatform, samples: PostSample[], tz: string): PlatformBest {
  const scored = samples.filter((s) => s.platform === platform).map((s) => ({ s, reach: reachOf(s.latest) })).filter((x): x is { s: PostSample; reach: number } => x.reach !== null);
  const typical = (): PlatformBest => ({ platform, source: 'typical', posts: scored.length, slots: TYPICAL[platform].map((x) => ({ ...x, score: 0, posts: 0 })) });
  if (scored.length < MIN_POSTS) return typical();
  const pct = percentiles(scored.map((x) => x.reach));
  const buckets = new Map<string, { slot: Slot; sum: number; n: number }>();
  scored.forEach((x, i) => {
    const slot = slotOf(x.s.publishedAt, tz);
    const key = `${slot.day}:${slot.hour}`;
    const b = buckets.get(key) ?? { slot, sum: 0, n: 0 };
    b.sum += pct[i]; b.n += 1;
    buckets.set(key, b);
  });
  const slots = Array.from(buckets.values()).filter((b) => b.n >= MIN_PER_SLOT)
    .map((b) => ({ ...b.slot, posts: b.n, score: Math.round((0.5 + (b.sum / b.n - 0.5) * (b.n / (b.n + SHRINK))) * 100) / 100 }))
    .sort((a, b) => b.score - a.score || b.posts - a.posts || a.day - b.day || a.hour - b.hour).slice(0, TOP);
  return slots.length ? { platform, source: 'yours', posts: scored.length, slots } : typical();
}

/** The next time (UTC ms) one of `slots` comes round in `tz`, at least `leadMs` after `now`. */
export function nextOccurrence(slots: Slot[], tz: string, now: number, leadMs = 30 * 60_000): number | null {
  if (!slots.length) return null;
  const want = new Set(slots.map((s) => `${s.day}:${s.hour}`));
  const start = Math.ceil((now + leadMs) / 3_600_000) * 3_600_000;
  for (let t = start; t < start + 8 * 24 * 3_600_000; t += 3_600_000) {
    const at = new Date(t);
    const s = slotOf(at, tz);
    // Only on the hour in that zone (zones with a 30 or 45 minute offset land on their own hour boundary).
    const minute = Number(new Intl.DateTimeFormat('en-US', { timeZone: tz, minute: '2-digit' }).format(at));
    if (minute !== 0) {
      const aligned = t + ((60 - minute) % 60) * 60_000;
      const s2 = slotOf(new Date(aligned), tz);
      if (want.has(`${s2.day}:${s2.hour}`) && aligned >= now + leadMs) return aligned;
      continue;
    }
    if (want.has(`${s.day}:${s.hour}`)) return t;
  }
  return null;
}
