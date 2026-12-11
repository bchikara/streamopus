import { Types } from 'mongoose';
import { SocialPost } from '../../models/SocialPost';
import { SocialError } from './types';

/**
 * TikTok's daily cap on direct posts per creator account through the
 * Content Posting API, counted from Cue's own posts (TikTok has no endpoint
 * for it), so a post waits for room instead of being refused with
 * spam_risk_too_many_posts (still handled in tiktokApi.ts when TikTok counts
 * posts made by other apps too). Inbox drafts are not counted: the creator
 * posts them in the TikTok app. One upload per account at a time
 * (publishSlots.ts) keeps the count exact.
 */

// OWNER-CONFIRM: TikTok documents "around 15" direct posts per creator per 24 hours, shared by every API client.
export const TIKTOK_DIRECT_POSTS_PER_DAY = 15;

const DAY_MS = 86_400_000;

/** Room for one more direct post now, or when the oldest in the 24-hour window drops out (plus a minute). */
export function tiktokCapPlan(recent: Date[], now = Date.now(), cap = TIKTOK_DIRECT_POSTS_PER_DAY): { ok: true } | { ok: false; error: SocialError } {
  const inWindow = recent.filter((d) => now - d.getTime() < DAY_MS).sort((a, b) => a.getTime() - b.getTime());
  if (inWindow.length < cap) return { ok: true };
  const oldest = inWindow[inWindow.length - cap];
  const retryAt = new Date(oldest.getTime() + DAY_MS + 60_000);
  return { ok: false, error: Object.assign(new SocialError('quota', `This TikTok account reached TikTok's limit of ${cap} posts from apps in 24 hours. Cue will post it when there is room again.`), { retryAt }) };
}

/** When this account's direct posts of the last day reached TikTok (the upload started). */
export async function recentDirectPosts(accountId: Types.ObjectId | string, now = Date.now()): Promise<Date[]> {
  const rows = await SocialPost.find({
    accountId, platform: 'tiktok', 'tiktok.mode': 'direct', status: { $in: ['processing', 'published'] },
    processingAt: { $gte: new Date(now - DAY_MS) },
  }).select('processingAt').lean<Array<{ processingAt?: Date }>>();
  return rows.map((r) => r.processingAt).filter((d): d is Date => d instanceof Date);
}
