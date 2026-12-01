import { nextReset, pacificDay, type QuotaStore } from '../../social/quota';

/**
 * How much of YouTube's daily quota live-chat alerts may spend. One budget
 * per Google Cloud project (10,000 units a day by default) is shared by every
 * Cue host and by uploads (1,600 units each). Alerts get their own slice
 * (ALERT_YOUTUBE_DAILY_UNITS, default 3,000 = 600 chat reads across all
 * hosts), and never eat into the last upload's worth of the project's
 * budget. When either runs out, the source shows "Paused to save YouTube
 * quota" until midnight Pacific. Every unit spent counts in both totals.
 */

/** Units per call on Google's quota calculator. */
export const YT_ALERT_UNITS = { broadcasts: 1, chatRead: 5 } as const;

export interface AlertBudget {
  /** The project's day total (shared with uploads). */
  project: QuotaStore;
  /** What alerts alone spent today. */
  alerts: QuotaStore;
  projectLimit: number;
  alertsLimit: number;
  /** Units always left for uploads. */
  reserve: number;
}

export type BudgetVerdict = { ok: true } | { ok: false; resumeAt: Date };

/** Pure rule: may a call costing `cost` go out now? */
export function budgetAllows(x: { projectUsed: number; alertsUsed: number; projectLimit: number; alertsLimit: number; reserve: number; cost: number }): boolean {
  return x.alertsUsed + x.cost <= x.alertsLimit && x.projectUsed + x.cost <= x.projectLimit - x.reserve;
}

export async function canSpend(b: AlertBudget, cost: number, now = Date.now()): Promise<BudgetVerdict> {
  const day = pacificDay(now);
  const [projectUsed, alertsUsed] = await Promise.all([b.project.used(day), b.alerts.used(day)]);
  if (budgetAllows({ projectUsed, alertsUsed, projectLimit: b.projectLimit, alertsLimit: b.alertsLimit, reserve: b.reserve, cost })) return { ok: true };
  return { ok: false, resumeAt: new Date(nextReset(now).getTime() + 5 * 60_000) };
}

export async function spend(b: AlertBudget, units: number, now = Date.now()): Promise<void> {
  const day = pacificDay(now);
  await Promise.all([b.project.add(day, units), b.alerts.add(day, units)]);
}

/** YouTube said the quota is gone: the whole project's day counts as spent. */
export async function exhausted(b: AlertBudget, now = Date.now()): Promise<void> {
  await b.project.exhaust(pacificDay(now), b.projectLimit);
}

/**
 * Wait before the next chat read: YouTube's own pollingIntervalMillis, never
 * under the configured floor, and twice that after ten reads in a row with
 * nothing for alerts (chat is usually quiet between Super Chats).
 */
export function nextPollMs(pollingIntervalMillis: number | undefined, floorMs: number, quietReads: number): number {
  const base = Math.max(floorMs, pollingIntervalMillis ?? 0);
  return quietReads >= 10 ? base * 2 : base;
}
