import { quotaError } from './metaGraph';
import type { SocialError } from './types';

/**
 * Meta's posting limits, tracked so a post waits instead of failing:
 * - Instagram: a rolling 24-hour count of posts made through apps per
 *   account, read from content_publishing_limit before each container and
 *   again before publishing it.
 * - Facebook Page Reels: a rolling 24-hour cap per Page, counted from Cue's
 *   own published posts (Meta has no endpoint for it).
 * - Graph API rate limits (per app and per Page/account) come back as error
 *   codes with a wait in the usage headers (metaGraph.ts metaFailure).
 */

// OWNER-CONFIRM: Meta documents 50 API-published posts per Instagram account per 24 hours (was 25 before 2024).
export const IG_POSTS_PER_DAY = 50;
// OWNER-CONFIRM: Page reels published through the API per Page per 24 hours.
export const FB_REELS_PER_DAY = 30;

const DAY_MS = 86_400_000;

/**
 * Whether there is room for one more post now. The window is rolling and
 * Meta does not say when the oldest post drops out, so a full one is asked
 * again in an hour.
 */
export function igLimitPlan(limit: { used: number; total: number }, now = Date.now()): { ok: true } | { ok: false; error: SocialError } {
  const total = limit.total || IG_POSTS_PER_DAY;
  if (limit.used < total) return { ok: true };
  return { ok: false, error: quotaError(`This Instagram account reached its limit of ${total} posts from apps in 24 hours. Cue will post it when there is room again.`, new Date(now + 3600_000)) };
}

/**
 * Facebook Reels cap from Cue's own record: `recent` are the publish times
 * of this Page's reels. When full, waits until the oldest in the window is
 * a day old (plus a minute).
 */
export function fbReelPlan(recent: Date[], now = Date.now(), cap = FB_REELS_PER_DAY): { ok: true } | { ok: false; error: SocialError } {
  const inWindow = recent.filter((d) => now - d.getTime() < DAY_MS).sort((a, b) => a.getTime() - b.getTime());
  if (inWindow.length < cap) return { ok: true };
  const oldest = inWindow[inWindow.length - cap];
  return { ok: false, error: quotaError(`This Page reached Facebook's limit of ${cap} reels from apps in 24 hours. Cue will post it when there is room again.`, new Date(oldest.getTime() + DAY_MS + 60_000)) };
}
