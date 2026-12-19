/**
 * How much of YouTube's daily quota live-chat alerts may spend. One budget
 * per Google Cloud project (10,000 units a day by default) is shared by every
 * Cue host and by uploads (1,600 units each). Alerts get their own slice
 * (ALERT_YOUTUBE_DAILY_UNITS, default 3,000 = 600 chat reads across all
 * hosts). The chat itself is read by the shared reader
 * (services/youtubeChat/policy.ts), which charges this slice only for the
 * reads the alerts would have made on their own pace and never reads into
 * the last two uploads' worth of the project's day. When either runs out,
 * the source shows "Paused to save YouTube quota" until midnight Pacific.
 */

/** Pure rule: may a call costing `cost` go out now? */
export function budgetAllows(x: { projectUsed: number; alertsUsed: number; projectLimit: number; alertsLimit: number; reserve: number; cost: number }): boolean {
  return x.alertsUsed + x.cost <= x.alertsLimit && x.projectUsed + x.cost <= x.projectLimit - x.reserve;
}

/**
 * Wait before the next chat read for alerts: YouTube's own
 * pollingIntervalMillis, never under the configured floor, and twice that
 * after ten reads in a row with nothing for alerts (chat is usually quiet
 * between Super Chats).
 */
export function nextPollMs(pollingIntervalMillis: number | undefined, floorMs: number, quietReads: number): number {
  const base = Math.max(floorMs, pollingIntervalMillis ?? 0);
  return quietReads >= 10 ? base * 2 : base;
}
