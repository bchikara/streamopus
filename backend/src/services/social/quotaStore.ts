import { ApiQuota } from '../../models/SocialPost';
import { socialConfig } from './config';
import { quotaView, type QuotaStore, type QuotaView } from './quota';

/** YouTube quota counted in Mongo, one row per Pacific day, kept 3 days. */
export const mongoQuotaStore: QuotaStore = {
  used: async (day) => (await ApiQuota.findById(`youtube:${day}`).lean<{ units: number }>())?.units ?? 0,
  add: async (day, units) => {
    await ApiQuota.updateOne({ _id: `youtube:${day}` }, { $inc: { units }, $setOnInsert: { expiresAt: new Date(Date.now() + 3 * 86_400_000) } }, { upsert: true });
  },
  exhaust: async (day, limit) => {
    await ApiQuota.updateOne({ _id: `youtube:${day}` }, { $max: { units: limit }, $setOnInsert: { expiresAt: new Date(Date.now() + 3 * 86_400_000) } }, { upsert: true });
  },
};

export function youtubeQuota(): Promise<QuotaView> {
  const cfg = socialConfig().youtube;
  return quotaView(mongoQuotaStore, cfg.dailyQuota, cfg.uploadUnits);
}
