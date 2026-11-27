/**
 * Shared shapes for publishing to YouTube, TikTok, Instagram and Facebook
 * Pages (services/social/). Instagram and Facebook share one Meta app.
 * Every call to a platform goes through an injected `Http` (fetch in the
 * server, a stub in the checks), so nothing here needs the network to test.
 */

export type SocialPlatform = 'youtube' | 'tiktok' | 'instagram' | 'facebook' | 'linkedin' | 'x';
export const SOCIAL_PLATFORMS: readonly SocialPlatform[] = ['youtube', 'tiktok', 'instagram', 'facebook', 'linkedin', 'x'];
export const isSocialPlatform = (v: unknown): v is SocialPlatform => (SOCIAL_PLATFORMS as readonly unknown[]).includes(v);

/** Instagram and Facebook Pages: one Meta app, one Facebook Login, Graph API calls. */
export type MetaPlatform = 'instagram' | 'facebook';
export const isMetaPlatform = (p: SocialPlatform): p is MetaPlatform => p === 'instagram' || p === 'facebook';

export const PLATFORM_NAME: Record<SocialPlatform, string> = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', x: 'X' };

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
