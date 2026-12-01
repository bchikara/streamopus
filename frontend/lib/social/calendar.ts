import { zonedParts } from './zoned';

/**
 * The month grid of the planner (Later's and Hootsuite's month view): six
 * weeks starting on Sunday, each day with the posts that fall on it in the
 * viewer's zone (scheduled ones by their time, the rest by when they went
 * out or were made). Pure, pinned by the check.
 */

export interface DayCell<T> { key: string; day: number; inMonth: boolean; today: boolean; posts: T[] }

export const dayKey = (y: number, m: number, d: number): string => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

export function postTime(p: { scheduledAt: string | null; publishedAt?: string; createdAt: string }): number {
  return new Date(p.scheduledAt ?? p.publishedAt ?? p.createdAt).getTime();
}

/** Six weeks covering `month` (1-12) of `year`, posts placed on their day in `tz`. */
export function monthGrid<T extends { scheduledAt: string | null; publishedAt?: string; createdAt: string }>(year: number, month: number, posts: T[], tz: string, now: number): DayCell<T>[] {
  const byDay = new Map<string, T[]>();
  for (const p of [...posts].sort((a, b) => postTime(a) - postTime(b))) {
    const z = zonedParts(postTime(p), tz);
    const k = dayKey(z.year, z.month, z.day);
    byDay.set(k, [...(byDay.get(k) ?? []), p]);
  }
  const t = zonedParts(now, tz);
  const todayKey = dayKey(t.year, t.month, t.day);
  const first = new Date(Date.UTC(year, month - 1, 1, 12));
  const start = first.getTime() - first.getUTCDay() * 86_400_000;
  const cells: DayCell<T>[] = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(start + i * 86_400_000);
    const k = dayKey(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
    cells.push({ key: k, day: d.getUTCDate(), inMonth: d.getUTCMonth() + 1 === month, today: k === todayKey, posts: byDay.get(k) ?? [] });
  }
  return cells;
}

/** The instants bounding a month grid, with a day to spare each side, for the list request. */
export function gridRange(year: number, month: number): { from: string; to: string } {
  const first = Date.UTC(year, month - 1, 1);
  return { from: new Date(first - 8 * 86_400_000).toISOString(), to: new Date(Date.UTC(year, month, 1) + 15 * 86_400_000).toISOString() };
}

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const;
