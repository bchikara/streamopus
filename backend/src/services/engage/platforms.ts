import { isSetUp, type SocialConfig } from '../social/config';
import { comingSoon } from '../../utils/comingSoon';
import { youtubeComments } from './youtubeComments';
import { facebookComments, instagramComments } from './metaComments';
import { ENGAGE_PLATFORM_NAME, ENGAGE_PLATFORMS, type EngageAdapter, type EngagePlatform } from './types';

/**
 * Which platforms the inbox can read and answer today, and why not for the
 * others. Never faked: a platform that is not available says so in one line.
 *
 * - YouTube: channel-wide comment threads (youtubeComments.ts).
 * - Instagram, Facebook (metaComments.ts, social-meta's accounts): the
 *   account's `externalId` is the Instagram user id / Page id the Graph API
 *   lists and answers as, its token the Page token, and comments are read per
 *   published post (SocialPost.remoteId: the Instagram media id, the Facebook
 *   video id). Needs the 'engage' purpose (instagram_manage_comments;
 *   pages_read_user_content + pages_manage_engagement), asked for from
 *   Settings > Publishing accounts. OWNER-CONFIRM: those permissions need Meta
 *   App Review before anyone outside the app's roles can use them.
 * - TikTok: its public APIs give apps like Cue no comment list or reply
 *   (comments are only in the Research API, for academic use).
 * - LinkedIn: comments need the Community Management API, a partner program
 *   Cue has not been admitted to.
 * - X: reading replies needs a paid API tier (search on conversation_id).
 */

export const ADAPTERS: Partial<Record<EngagePlatform, EngageAdapter>> = { youtube: youtubeComments, instagram: instagramComments, facebook: facebookComments };

const NOT_YET: Record<Exclude<EngagePlatform, 'youtube' | 'instagram' | 'facebook'>, string> = {
  tiktok: 'TikTok comments are not available: TikTok does not let apps like Cue read or answer comments.',
  linkedin: 'LinkedIn comments are not available yet: LinkedIn has to admit Cue to its community API first.',
  x: 'X replies are not available yet: they need a paid X API plan.',
};

/**
 * state: 'ready' (Cue can read and answer comments there), 'not-set-up'
 * (built, but this deployment has no OAuth app for it yet: creators read
 * "coming soon to Cue"), 'not-available' (the platform does not allow it).
 */
export type EngagePlatformState = 'ready' | 'not-set-up' | 'not-available';
export interface EngagePlatformStatus { platform: EngagePlatform; available: boolean; state: EngagePlatformState; message: string }

export function platformStatuses(cfg: SocialConfig): EngagePlatformStatus[] {
  return ENGAGE_PLATFORMS.map((p) => {
    if (p === 'youtube' || p === 'instagram' || p === 'facebook') {
      const up = isSetUp(cfg, p);
      return { platform: p, available: up, state: up ? 'ready' : 'not-set-up', message: up ? '' : comingSoon(`${ENGAGE_PLATFORM_NAME[p]} comments`, true) };
    }
    return { platform: p, available: false, state: 'not-available', message: NOT_YET[p] };
  });
}

export const adapterFor = (platform: string): EngageAdapter | null => ADAPTERS[platform as EngagePlatform] ?? null;
