import { isSetUp, type SocialConfig } from '../social/config';
import { youtubeComments } from './youtubeComments';
import { ENGAGE_PLATFORMS, type EngageAdapter, type EngagePlatform } from './types';

/**
 * Which platforms the inbox can read and answer today, and why not for the
 * others. Only YouTube is wired: its account model and OAuth live on this
 * branch. Never faked: a platform that is not available says so in one line.
 *
 * - Instagram, Facebook: adapters built and checked (metaComments.ts) but
 *   there is no way to connect those accounts on this branch (social-meta).
 * - TikTok: its public APIs give apps like Cue no comment list or reply
 *   (comments are only in the Research API, for academic use).
 * - LinkedIn: comments need the Community Management API, a partner program
 *   Cue has not been admitted to; accounts are on another branch.
 * - X: reading replies needs a paid API tier (search on conversation_id);
 *   accounts are on another branch.
 */

export const ADAPTERS: Partial<Record<EngagePlatform, EngageAdapter>> = { youtube: youtubeComments };

const NOT_YET: Record<Exclude<EngagePlatform, 'youtube'>, string> = {
  instagram: 'Instagram comments are not available yet: connecting Instagram accounts comes first.',
  facebook: 'Facebook comments are not available yet: connecting Facebook Pages comes first.',
  tiktok: 'TikTok comments are not available: TikTok does not let apps like Cue read or answer comments.',
  linkedin: 'LinkedIn comments are not available yet: LinkedIn has to admit Cue to its community API first.',
  x: 'X replies are not available yet: they need a paid X API plan and connecting X accounts.',
};

export interface EngagePlatformStatus { platform: EngagePlatform; available: boolean; message: string }

export function platformStatuses(cfg: SocialConfig): EngagePlatformStatus[] {
  return ENGAGE_PLATFORMS.map((p) => {
    if (p === 'youtube') {
      const up = isSetUp(cfg, 'youtube');
      return { platform: p, available: up, message: up ? '' : 'YouTube is not set up on this server yet.' };
    }
    return { platform: p, available: false, message: NOT_YET[p] };
  });
}

export const adapterFor = (platform: string): EngageAdapter | null => ADAPTERS[platform as EngagePlatform] ?? null;
