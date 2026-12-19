/**
 * Shared shapes for connected platform accounts (services/social/): publishing
 * to YouTube, TikTok, Instagram, Facebook Pages, LinkedIn and X (Instagram and
 * Facebook share one Meta app), and going live by signing in (YouTube, Twitch).
 * Every call to a platform goes through an injected `Http` (fetch in the
 * server, a stub in the checks), so nothing here needs the network to test.
 */

export type SocialPlatform = 'youtube' | 'tiktok' | 'instagram' | 'facebook' | 'linkedin' | 'x' | 'twitch';
export const SOCIAL_PLATFORMS: readonly SocialPlatform[] = ['youtube', 'tiktok', 'instagram', 'facebook', 'linkedin', 'x', 'twitch'];
export const isSocialPlatform = (v: unknown): v is SocialPlatform => (SOCIAL_PLATFORMS as readonly unknown[]).includes(v);

/** Where videos can be posted (the composer); Twitch is for going live only. */
export type PublishPlatform = Exclude<SocialPlatform, 'twitch'>;
export const PUBLISH_PLATFORMS: readonly PublishPlatform[] = ['youtube', 'tiktok', 'instagram', 'facebook', 'linkedin', 'x'];
export const isPublishPlatform = (v: unknown): v is PublishPlatform => (PUBLISH_PLATFORMS as readonly unknown[]).includes(v);
/** Where Cue can go live by signing in (services/social/liveConnect.ts). */
export type LivePlatform = 'youtube' | 'twitch';
export const isLivePlatform = (v: unknown): v is LivePlatform => v === 'youtube' || v === 'twitch';

/** Instagram and Facebook Pages: one Meta app, one Facebook Login, Graph API calls. */
export type MetaPlatform = 'instagram' | 'facebook';
export const isMetaPlatform = (p: SocialPlatform): p is MetaPlatform => p === 'instagram' || p === 'facebook';

/**
 * What a connection is for. Each purpose adds its own scopes (oauth.ts
 * scopesFor), so another feature (alerts, chat) adds a purpose instead of a
 * second token store: 'publish' uploads videos, 'live' goes live by signing
 * in (YouTube, Twitch), 'engage' reads and answers comments (services/engage/),
 * 'analytics' reads how posts did (services/social/metrics/), 'alerts' hears
 * Twitch follows, subs and cheers for on-stream alerts (services/alerts/sources/),
 * 'moderate' deletes, times out and bans in the live chat (services/streamChat/).
 */
export type ConnectPurpose = 'publish' | 'live' | 'engage' | 'analytics' | 'alerts' | 'moderate';
export const CONNECT_PURPOSES: readonly ConnectPurpose[] = ['publish', 'live', 'engage', 'analytics', 'alerts', 'moderate'];
export const isConnectPurpose = (v: unknown): v is ConnectPurpose => (CONNECT_PURPOSES as readonly unknown[]).includes(v);

export const PLATFORM_NAME: Record<SocialPlatform, string> = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', x: 'X', twitch: 'Twitch' };

export type Http = (url: string, init?: RequestInit) => Promise<Response>;

/** Reads bytes [start, end] (inclusive) of the file being published. */
export type ReadRange = (start: number, end: number) => Promise<Buffer>;

/**
 * Why a platform call failed. `kind` drives what the worker does: retry
 * later (transient), refresh the token once (auth), wait for the quota day to
 * end (quota), start the upload again (expired), or stop and tell the person
 * (fatal, reconnect). `message` is plain words for the person.
 */
export type SocialErrorKind = 'transient' | 'auth' | 'quota' | 'expired' | 'fatal' | 'reconnect';

export class SocialError extends Error {
  constructor(public kind: SocialErrorKind, message: string, public status = 0, public reason = '') {
    super(message);
    this.name = 'SocialError';
  }
}

export const isSocialError = (e: unknown): e is SocialError => e instanceof SocialError;

/** Tokens as a platform hands them over (plain; sealed before they are stored). */
export interface TokenSet {
  accessToken: string;
  refreshToken?: string;
  /** When the access token stops working. */
  expiresAt: Date;
  /** When the refresh token stops working (TikTok: a year); absent: until revoked. */
  refreshExpiresAt?: Date;
  scopes: string[];
}

/** Who the connected account is on the platform. */
export interface PlatformProfile {
  externalId: string;
  name: string;
  handle?: string;
  avatarUrl?: string;
  /** LinkedIn: Company Pages this member administers (only with organization posting on). */
  organizations?: Array<{ urn: string; name: string }>;
  /** X: the account's post length (280, or longer with a paid subscription). */
  textLimit?: number;
}

/** Reads a JSON body without throwing (an empty or HTML answer gives null). */
export async function jsonOf(res: Response): Promise<unknown> {
  const text = await res.text().catch(() => '');
  if (!text) return null;
  try { return JSON.parse(text) as unknown; } catch { return null; }
}

export const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
export const asString = (v: unknown): string => (typeof v === 'string' ? v : '');
export const asNumber = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
