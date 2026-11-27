import { env } from '../../config/env';
import { PLATFORM_NAME, type SocialPlatform } from './types';

/**
 * Whether each platform is set up on this server and how far its review has
 * got. The owner adds the OAuth app credentials later: until then every
 * publishing endpoint answers a calm "not set up" (503, code 'not-set-up')
 * and the app says so instead of failing.
 */

export interface PlatformCreds { clientId: string; clientSecret: string; audited: boolean }

export interface SocialConfig {
  youtube: PlatformCreds & { dailyQuota: number; uploadUnits: number };
  tiktok: PlatformCreds;
  linkedin: PlatformCreds & { orgPosting: boolean; apiVersion: string };
  x: PlatformCreds;
  /** The API's public address, for redirect URIs (empty: taken from the request). */
  publicApiUrl: string;
  /** Where the person lands after connecting. */
  frontendUrl: string;
}

export function socialConfig(): SocialConfig {
  return {
    youtube: {
      clientId: env.YOUTUBE_CLIENT_ID, clientSecret: env.YOUTUBE_CLIENT_SECRET, audited: env.YOUTUBE_AUDITED,
      dailyQuota: env.YOUTUBE_DAILY_QUOTA, uploadUnits: env.YOUTUBE_UPLOAD_UNITS,
    },
    tiktok: { clientId: env.TIKTOK_CLIENT_KEY, clientSecret: env.TIKTOK_CLIENT_SECRET, audited: env.TIKTOK_AUDITED },
    // No posting review for either: LinkedIn's "Share on LinkedIn" and X's OAuth 2.0 are self-serve (OWNER-CONFIRM in the app dashboards).
    linkedin: { clientId: env.LINKEDIN_CLIENT_ID, clientSecret: env.LINKEDIN_CLIENT_SECRET, audited: true, orgPosting: env.LINKEDIN_ORG_POSTING, apiVersion: env.LINKEDIN_API_VERSION },
    x: { clientId: env.X_CLIENT_ID, clientSecret: env.X_CLIENT_SECRET, audited: true },
    publicApiUrl: env.PUBLIC_API_URL.replace(/\/+$/, ''),
    frontendUrl: (env.FRONTEND_URL.split(',')[0] ?? '').trim().replace(/\/+$/, ''),
  };
}

export const isSetUp = (cfg: SocialConfig, p: SocialPlatform): boolean => Boolean(cfg[p].clientId && cfg[p].clientSecret);

export const notSetUpMessage = (p: SocialPlatform): string => `Publishing to ${PLATFORM_NAME[p]} is not set up on this server yet.`;

export function redirectUri(cfg: SocialConfig, p: SocialPlatform, requestBase: string): string {
  const base = cfg.publicApiUrl || requestBase.replace(/\/+$/, '');
  return `${base}/api/social/oauth/${p}/callback`;
}

/** What the composer and Settings show about each platform. */
export interface PlatformStatus {
  setUp: boolean;
  audited: boolean;
  message: string;
  /** One calm line on what the review means for posts today. */
  reviewNote: string;
}

export function platformStatus(cfg: SocialConfig, p: SocialPlatform): PlatformStatus {
  const setUp = isSetUp(cfg, p);
  const audited = cfg[p].audited;
  const reviewNote = audited ? ''
    : p === 'youtube' ? 'Uploads stay private until YouTube approves Cue. You can make them public in YouTube Studio.'
      : 'Videos go to your TikTok inbox as drafts until TikTok approves Cue. Finish and post them in the TikTok app.';
  return { setUp, audited, message: setUp ? '' : notSetUpMessage(p), reviewNote };
}
