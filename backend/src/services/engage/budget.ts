import { ApiQuota } from '../../models/SocialPost';
import { pacificDay, uploadCost, type QuotaStore } from '../social/quota';

/**
 * YouTube quota for comments, counted in the SAME daily budget as uploads
 * (one Google Cloud project, one 10,000-unit day). Two guards so comments can
 * never starve publishing:
 *
 * - The Engager's own share: at most `engageShare` of the day (default 20%,
 *   2,000 units: about 2,000 empty polls, or 40 replies).
 * - A floor kept free for uploads: after a comment call at least
 *   `reserveUploads` uploads (with thumbnail) must still fit (default 2).
 *
 * Every unit spent is added to the shared counter (uploads see it) and to the
 * Engager's own counter (`youtube-engage:<day>`).
 */

export interface EngageBudgetCfg { limit: number; uploadUnits: number; engageShare: number; reserveUploads: number }

export interface EngageBudget {
  /** Whether `units` may be spent now. */
  canSpend(units: number, now?: number): Promise<boolean>;
  spend(units: number, now?: number): Promise<void>;
  /** Units the Engager used today, and its cap. */
  view(now?: number): Promise<{ used: number; cap: number }>;
}

export const engageCap = (cfg: EngageBudgetCfg): number => Math.floor(cfg.limit * Math.min(1, Math.max(0, cfg.engageShare)));

/** Pure decision, for the checks. */
export function allowed(cfg: EngageBudgetCfg, totalUsed: number, engageUsed: number, units: number): boolean {
  if (units <= 0) return true;
  if (engageUsed + units > engageCap(cfg)) return false;
  const floor = cfg.reserveUploads * uploadCost(cfg.uploadUnits, true);
  return totalUsed + units <= cfg.limit - floor;
}

/** A budget over the shared quota store plus the Engager's own day counter. */
export function makeBudget(shared: QuotaStore, own: QuotaStore, cfg: EngageBudgetCfg): EngageBudget {
  return {
    async canSpend(units, now = Date.now()) {
      const day = pacificDay(now);
      const [total, mine] = await Promise.all([shared.used(day), own.used(day)]);
      return allowed(cfg, total, mine, units);
    },
    async spend(units, now = Date.now()) {
      if (units <= 0) return;
      const day = pacificDay(now);
      await Promise.all([shared.add(day, units), own.add(day, units)]);
    },
    async view(now = Date.now()) {
      return { used: await own.used(pacificDay(now)), cap: engageCap(cfg) };
    },
  };
}

/** The Engager's own counter in Mongo (same collection as the upload count, kept 3 days). */
export const mongoEngageStore: QuotaStore = {
  used: async (day) => (await ApiQuota.findById(`youtube-engage:${day}`).lean<{ units: number }>())?.units ?? 0,
  add: async (day, units) => {
    await ApiQuota.updateOne({ _id: `youtube-engage:${day}` }, { $inc: { units }, $setOnInsert: { expiresAt: new Date(Date.now() + 3 * 86_400_000) } }, { upsert: true });
  },
  exhaust: async (day, limit) => {
    await ApiQuota.updateOne({ _id: `youtube-engage:${day}` }, { $max: { units: limit }, $setOnInsert: { expiresAt: new Date(Date.now() + 3 * 86_400_000) } }, { upsert: true });
  },
};
