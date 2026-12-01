import { env } from '../../config/env';
import { PLATFORM_NAME, type ConnectPurpose, type SocialPlatform } from './types';

/**
 * Whether each platform is set up on this server and how far its review has
 * got. The owner adds the OAuth app credentials later: until then every
 * publishing endpoint answers a calm "not set up" (503, code 'not-set-up')
 * and the app says so instead of failing.
 */

export interface PlatformCreds { clientId: string; clientSecret: string; audited: boolean }

export interface SocialConfig {
  /** metricsReserve: units kept for uploads; results fetching never spends into them. */
  youtube: PlatformCreds & { dailyQuota: number; uploadUnits: number; metricsReserve: number };
  tiktok: PlatformCreds;
  /** Instagram and Facebook use the same Meta app (META_APP_ID/SECRET); `audited` is App Review. */
  instagram: PlatformCreds;
  facebook: PlatformCreds;
  /** Facebook Login for Business configuration id; empty sends scopes. */
  metaConfigId: string;
  linkedin: PlatformCreds & { orgPosting: boolean; apiVersion: string; postAnalytics?: boolean };
  x: PlatformCreds;
  /** Going live on Twitch by signing in (no review: a developer app is enough). */
  twitch: PlatformCreds;
  /** The API's public address, for redirect URIs (empty: taken from the request). */
  publicApiUrl: string;
  /** Where the person lands after connecting. */
  frontendUrl: string;
}

export function socialConfig(): SocialConfig {
  const meta: PlatformCreds = { clientId: env.META_APP_ID, clientSecret: env.META_APP_SECRET, audited: env.META_APP_REVIEWED };
  return {
    youtube: {
      clientId: env.YOUTUBE_CLIENT_ID, clientSecret: env.YOUTUBE_CLIENT_SECRET, audited: env.YOUTUBE_AUDITED,
      dailyQuota: env.YOUTUBE_DAILY_QUOTA, uploadUnits: env.YOUTUBE_UPLOAD_UNITS, metricsReserve: env.YOUTUBE_METRICS_RESERVE,
    },
    tiktok: { clientId: env.TIKTOK_CLIENT_KEY, clientSecret: env.TIKTOK_CLIENT_SECRET, audited: env.TIKTOK_AUDITED },
    instagram: meta,
    facebook: meta,
    metaConfigId: env.META_CONFIG_ID,
    // No posting review for either: LinkedIn's "Share on LinkedIn" and X's OAuth 2.0 are self-serve (OWNER-CONFIRM in the app dashboards).
    linkedin: { clientId: env.LINKEDIN_CLIENT_ID, clientSecret: env.LINKEDIN_CLIENT_SECRET, audited: true, orgPosting: env.LINKEDIN_ORG_POSTING, apiVersion: env.LINKEDIN_API_VERSION, postAnalytics: env.LINKEDIN_POST_ANALYTICS },
    x: { clientId: env.X_CLIENT_ID, clientSecret: env.X_CLIENT_SECRET, audited: true },
    twitch: { clientId: env.TWITCH_CLIENT_ID, clientSecret: env.TWITCH_CLIENT_SECRET, audited: true },
    publicApiUrl: env.PUBLIC_API_URL.replace(/\/+$/, ''),
    frontendUrl: (env.FRONTEND_URL.split(',')[0] ?? '').trim().replace(/\/+$/, ''),
  };
}

export const isSetUp = (cfg: SocialConfig, p: SocialPlatform): boolean => Boolean(cfg[p].clientId && cfg[p].clientSecret);

export const notSetUpMessage = (p: SocialPlatform, purpose: ConnectPurpose = p === 'twitch' ? 'live' : 'publish'): string => (purpose === 'live'
  ? `Going live on ${PLATFORM_NAME[p]} by signing in is not set up on this server yet. A stream key still works.`
  : purpose === 'analytics' && p === 'linkedin'
    ? 'Reading LinkedIn results waits for LinkedIn to approve Cue for post analytics on this server.'
    : `Publishing to ${PLATFORM_NAME[p]} is not set up on this server yet.`);

export function redirectUri(cfg: SocialConfig, p: SocialPlatform, requestBase: string): string {
  const base = cfg.publicApiUrl || requestBase.replace(/\/+$/, '');
  return `${base}/api/social/oauth/${p}/callback`;
}

const REVIEW_NOTE: Record<SocialPlatform, string> = {
  youtube: 'Uploads stay private until YouTube approves Cue. You can make them public in YouTube Studio.',
  tiktok: 'Videos go to your TikTok inbox as drafts until TikTok approves Cue. Finish and post them in the TikTok app.',
  instagram: 'Until Meta approves Cue, only people added to Cue\'s Meta app can connect an Instagram account.',
  facebook: 'Until Meta approves Cue, only people added to Cue\'s Meta app can connect a Facebook Page.',
  // Both are self-serve (audited: true), so no note is shown.
  linkedin: '',
  x: '',
  // Going live only; a developer app is enough.
  twitch: '',
};

/** What the composer and Settings show about each platform. */
export interface PlatformStatus {
  setUp: boolean;
  audited: boolean;
  message: string;
  /** One calm line on what the review means for posts today. */
  reviewNote: string;
  /** Going live by signing in (YouTube, Twitch): empty when set up, else the calm line that a stream key still works. */
  liveMessage: string;
}

export function platformStatus(cfg: SocialConfig, p: SocialPlatform): PlatformStatus {
  const setUp = isSetUp(cfg, p);
  const audited = cfg[p].audited;
  const reviewNote = audited ? '' : REVIEW_NOTE[p];
  return { setUp, audited, message: setUp ? '' : notSetUpMessage(p), liveMessage: setUp ? '' : notSetUpMessage(p, 'live'), reviewNote };
}
