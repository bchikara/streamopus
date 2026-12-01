import { createHash, randomBytes } from 'crypto';
import type { PlatformCreds } from './config';
import { asNumber, asRecord, asString, jsonOf, SocialError, type Http, type SocialPlatform, type TokenSet } from './types';

/**
 * OAuth for connecting a channel: the authorize address (with state, and
 * PKCE for Google), the code exchange, refresh and revoke, as plain REST
 * calls through an injected `Http`.
 *
 * Google (YouTube): authorization code + PKCE S256, offline access so a
 * refresh token comes back, prompt=consent so it comes back on a reconnect.
 * Scopes by purpose (SCOPE_PURPOSES): publish = youtube.upload (videos.insert,
 * thumbnails.set) and youtube.readonly (the channel's name, a video's
 * processing status and its public counts); analytics = yt-analytics.readonly
 * (watch time, average view duration, shares, subscribers gained per video).
 *
 * TikTok (Login Kit for Web): authorization code with state. TikTok's PKCE is
 * for its desktop and mobile kits (and hashes to hex, not base64url), so the
 * web flow relies on state, bound to the browser by a cookie (accounts.ts).
 * Scopes: publish = user.info.basic (name, picture), video.upload (drafts to
 * the inbox), video.publish (direct posts); analytics = video.list (a posted
 * video's views, likes, comments and shares).
 *
 * Every purpose is asked for on connect. Google lets a person untick a
 * scope, and accounts connected before a purpose existed lack it, so what
 * was granted is read per purpose (hasPurpose) and a missing one is a calm
 * "reconnect to allow", never an error.
 */

export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
export const TIKTOK_AUTH_URL = 'https://www.tiktok.com/v2/auth/authorize/';
export const TIKTOK_TOKEN_URL = 'https://open.tiktokapis.com/v2/oauth/token/';
export const TIKTOK_REVOKE_URL = 'https://open.tiktokapis.com/v2/oauth/revoke/';

export type ScopePurpose = 'publish' | 'analytics';

export const SCOPE_PURPOSES: Record<SocialPlatform, Record<ScopePurpose, string[]>> = {
  youtube: {
    publish: ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'],
    analytics: ['https://www.googleapis.com/auth/yt-analytics.readonly'],
  },
  tiktok: {
    publish: ['user.info.basic', 'video.upload', 'video.publish'],
    analytics: ['video.list'],
  },
};

const allOf = (p: SocialPlatform): string[] => [...new Set(Object.values(SCOPE_PURPOSES[p]).flat())];

/** Everything asked for on connect. */
export const SCOPES: Record<SocialPlatform, string[]> = { youtube: allOf('youtube'), tiktok: allOf('tiktok') };

/** Whether the granted scopes cover a purpose (Google answers full URLs, TikTok bare names). */
export function hasPurpose(platform: SocialPlatform, granted: readonly string[], purpose: ScopePurpose): boolean {
  const have = new Set(granted.map((g) => g.trim()));
  return SCOPE_PURPOSES[platform][purpose].every((s) => have.has(s));
}

const b64url = (b: Buffer): string => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** A PKCE verifier (43 characters of the unreserved set) and its S256 challenge (RFC 7636). */
export function makePkce(): { verifier: string; challenge: string } {
  const verifier = b64url(randomBytes(32));
  return { verifier, challenge: pkceChallenge(verifier) };
}

export const pkceChallenge = (verifier: string): string => b64url(createHash('sha256').update(verifier).digest());

/** 256 random bits for state and the browser-binding cookie. */
export const randomToken = (): string => b64url(randomBytes(32));
export const hashToken = (t: string): string => createHash('sha256').update(t).digest('hex');

export interface AuthUrlInput { creds: PlatformCreds; redirectUri: string; state: string; challenge?: string }

export function authUrl(platform: SocialPlatform, x: AuthUrlInput): string {
  if (platform === 'youtube') {
    const q = new URLSearchParams({
      client_id: x.creds.clientId, redirect_uri: x.redirectUri, response_type: 'code', scope: SCOPES.youtube.join(' '),
      access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state: x.state,
      code_challenge: x.challenge ?? '', code_challenge_method: 'S256',
    });
    return `${GOOGLE_AUTH_URL}?${q.toString()}`;
  }
  const q = new URLSearchParams({ client_key: x.creds.clientId, redirect_uri: x.redirectUri, response_type: 'code', scope: SCOPES.tiktok.join(','), state: x.state });
  return `${TIKTOK_AUTH_URL}?${q.toString()}`;
}

const FORM = { 'content-type': 'application/x-www-form-urlencoded' };

function tokenSet(body: Record<string, unknown>, now: number, fallbackScopes: string[]): TokenSet {
  const access = asString(body.access_token);
  if (!access) throw new SocialError('fatal', 'The platform did not hand over access. Try connecting again.');
  const scopeRaw = asString(body.scope);
  const refreshIn = asNumber(body.refresh_expires_in);
  return {
    accessToken: access,
    refreshToken: asString(body.refresh_token) || undefined,
    expiresAt: new Date(now + Math.max(60, asNumber(body.expires_in) || 3600) * 1000),
    refreshExpiresAt: refreshIn ? new Date(now + refreshIn * 1000) : undefined,
    scopes: scopeRaw ? scopeRaw.split(/[ ,]+/).filter(Boolean) : fallbackScopes,
  };
}

/** A refused token call: a dead grant means the person must connect again; 5xx and no answer are worth retrying. */
function tokenFailure(status: number, body: Record<string, unknown>): SocialError {
  const code = asString(body.error);
  const said = asString(body.error_description) || asString(asRecord(body.error).message) || code;
  if (code === 'invalid_grant' || code === 'invalid_token' || status === 401) {
    return new SocialError('reconnect', 'Cue no longer has access to this account. Reconnect it in Settings > Connected accounts.', status, code);
  }
  if (status >= 500 || status === 429 || status === 0) return new SocialError('transient', 'The platform did not answer. Cue will try again.', status, code);
  return new SocialError('fatal', said ? `The platform refused: ${said}` : 'The platform refused the sign-in.', status, code);
}

async function postForm(http: Http, url: string, form: Record<string, string>): Promise<{ status: number; body: Record<string, unknown> }> {
  let res: Response;
  try {
    res = await http(url, { method: 'POST', headers: FORM, body: new URLSearchParams(form).toString() });
  } catch {
    throw new SocialError('transient', 'The platform did not answer. Cue will try again.');
  }
  return { status: res.status, body: asRecord(await jsonOf(res)) };
}

export interface ExchangeInput { creds: PlatformCreds; code: string; redirectUri: string; verifier?: string; now?: number }

/** The code from the redirect, exchanged for tokens. */
export async function exchangeCode(http: Http, platform: SocialPlatform, x: ExchangeInput): Promise<TokenSet> {
  const form: Record<string, string> = platform === 'youtube'
    ? { code: x.code, client_id: x.creds.clientId, client_secret: x.creds.clientSecret, redirect_uri: x.redirectUri, grant_type: 'authorization_code', code_verifier: x.verifier ?? '' }
    : { code: x.code, client_key: x.creds.clientId, client_secret: x.creds.clientSecret, redirect_uri: x.redirectUri, grant_type: 'authorization_code' };
  const r = await postForm(http, platform === 'youtube' ? GOOGLE_TOKEN_URL : TIKTOK_TOKEN_URL, form);
  if (r.status !== 200 || r.body.error) throw tokenFailure(r.status, r.body);
  return tokenSet(r.body, x.now ?? Date.now(), SCOPES[platform]);
}

/** A new access token from the refresh token. Google keeps the old refresh token; TikTok may hand a new one. */
export async function refreshTokens(http: Http, platform: SocialPlatform, creds: PlatformCreds, refreshToken: string, now = Date.now()): Promise<TokenSet> {
  const form: Record<string, string> = platform === 'youtube'
    ? { client_id: creds.clientId, client_secret: creds.clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' }
    : { client_key: creds.clientId, client_secret: creds.clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' };
  const r = await postForm(http, platform === 'youtube' ? GOOGLE_TOKEN_URL : TIKTOK_TOKEN_URL, form);
  if (r.status !== 200 || r.body.error) throw tokenFailure(r.status, r.body);
  const set = tokenSet(r.body, now, SCOPES[platform]);
  return { ...set, refreshToken: set.refreshToken ?? refreshToken };
}

/** Tells the platform to forget Cue's access. Best effort: false when it did not confirm. */
export async function revokeToken(http: Http, platform: SocialPlatform, creds: PlatformCreds, token: string): Promise<boolean> {
  try {
    const r = platform === 'youtube'
      ? await postForm(http, GOOGLE_REVOKE_URL, { token })
      : await postForm(http, TIKTOK_REVOKE_URL, { client_key: creds.clientId, client_secret: creds.clientSecret, token });
    return r.status === 200;
  } catch {
    return false;
  }
}

/** Refresh when the access token has under five minutes left. */
export const needsRefresh = (expiresAt: Date | undefined, now = Date.now()): boolean => !expiresAt || expiresAt.getTime() - now < 5 * 60_000;
