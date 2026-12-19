import type { PlatformCreds } from './config';
import { asNumber, asRecord, asString, jsonOf, SocialError, type Http, type TokenSet } from './types';

/**
 * OAuth for LinkedIn and X, kept apart from oauth.ts (YouTube, TikTok) so
 * each platform family stays small. oauth.ts hands these two platforms here.
 *
 * LinkedIn (3-legged OAuth 2.0, learn.microsoft.com/linkedin/shared/authentication):
 * authorization code with state, no PKCE for web apps. Scopes: openid and
 * profile (Sign In with LinkedIn using OpenID Connect: the member's id and
 * name from /v2/userinfo), w_member_social (Share on LinkedIn: post as the
 * member). With LINKEDIN_ORG_POSTING (Community Management API, reviewed by
 * LinkedIn) also w_organization_social and r_organization_admin (post as a
 * Company Page the member administers, and list those pages). Access tokens
 * last 60 days; refresh tokens are only issued to apps LinkedIn enabled for
 * them (OWNER-CONFIRM in the app's Auth tab), so without one the person
 * reconnects when the token runs out.
 *
 * X (OAuth 2.0 authorization code with PKCE, docs.x.com/resources/fundamentals/authentication):
 * confidential client, so the token, refresh and revoke calls carry HTTP
 * Basic client credentials. Scopes: tweet.read and users.read (the account,
 * required alongside tweet.write), tweet.write, media.write (video upload),
 * offline.access (a refresh token). Access tokens last 2 hours; each refresh
 * hands a new refresh token (the old one stops working).
 */

export const LINKEDIN_AUTH_URL = 'https://www.linkedin.com/oauth/v2/authorization';
export const LINKEDIN_TOKEN_URL = 'https://www.linkedin.com/oauth/v2/accessToken';
export const LINKEDIN_REVOKE_URL = 'https://www.linkedin.com/oauth/v2/revoke';
export const X_AUTH_URL = 'https://x.com/i/oauth2/authorize';
export const X_TOKEN_URL = 'https://api.x.com/2/oauth2/token';
export const X_REVOKE_URL = 'https://api.x.com/2/oauth2/revoke';

export type LxPlatform = 'linkedin' | 'x';
export const isLx = (p: string): p is LxPlatform => p === 'linkedin' || p === 'x';

export const LINKEDIN_SCOPES = ['openid', 'profile', 'w_member_social'];
export const LINKEDIN_ORG_SCOPES = ['w_organization_social', 'r_organization_admin'];
/**
 * Post results (services/social/metrics/linkedinMetrics.ts), both part of the
 * Community Management API that LinkedIn must approve for the app
 * (LINKEDIN_POST_ANALYTICS): r_member_postAnalytics for the member's own
 * posts, r_organization_social for a Company Page's share statistics (only
 * with Company Page posting).
 */
export const LINKEDIN_MEMBER_ANALYTICS = 'r_member_postAnalytics';
export const LINKEDIN_ORG_ANALYTICS = 'r_organization_social';
export const LINKEDIN_ANALYTICS_SCOPES = [LINKEDIN_MEMBER_ANALYTICS, LINKEDIN_ORG_ANALYTICS];
export const X_SCOPES = ['tweet.read', 'tweet.write', 'users.read', 'media.write', 'offline.access'];

type LiCreds = PlatformCreds & { orgPosting?: boolean; postAnalytics?: boolean };
/** LinkedIn's creds carry the organization flag (config.ts); plain creds mean member posting only. */
const orgPosting = (creds: PlatformCreds): boolean => (creds as LiCreds).orgPosting === true;
/** LinkedIn approved post analytics for this app (LINKEDIN_POST_ANALYTICS). */
export const liPostAnalytics = (creds: PlatformCreds): boolean => (creds as LiCreds).postAnalytics === true;

/**
 * What a connect asks for. X: its publishing scopes already read posts
 * (tweet.read), so results add nothing. LinkedIn: results add the analytics
 * scopes only when asked for ('analytics') and LinkedIn approved them, and
 * the Company Page one only with Company Page posting; asking for a scope the
 * app lacks would make LinkedIn refuse the whole sign-in.
 */
export function lxScopes(p: LxPlatform, creds: PlatformCreds, analytics = false): string[] {
  if (p === 'x') return X_SCOPES;
  const org = orgPosting(creds);
  const base = org ? [...LINKEDIN_SCOPES, ...LINKEDIN_ORG_SCOPES] : LINKEDIN_SCOPES;
  if (!analytics || !liPostAnalytics(creds)) return base;
  return [...base, LINKEDIN_MEMBER_ANALYTICS, ...(org ? [LINKEDIN_ORG_ANALYTICS] : [])];
}

/** Both use PKCE? Only X: LinkedIn's web flow relies on state, bound to the browser by the cookie. */
export const usesPkce = (p: string): boolean => p === 'youtube' || p === 'x';

/** `scopes`: what the purposes need (oauth.ts scopesFor); for LinkedIn only whether results were asked for is read from it. */
export interface LxAuthInput { creds: PlatformCreds; redirectUri: string; state: string; challenge?: string; scopes?: string[] }

export function lxAuthUrl(p: LxPlatform, x: LxAuthInput): string {
  const scope = lxScopes(p, x.creds, (x.scopes ?? []).includes(LINKEDIN_MEMBER_ANALYTICS)).join(' ');
  if (p === 'linkedin') {
    const q = new URLSearchParams({ response_type: 'code', client_id: x.creds.clientId, redirect_uri: x.redirectUri, state: x.state, scope });
    return `${LINKEDIN_AUTH_URL}?${q.toString()}`;
  }
  const q = new URLSearchParams({
    response_type: 'code', client_id: x.creds.clientId, redirect_uri: x.redirectUri, scope, state: x.state,
    code_challenge: x.challenge ?? '', code_challenge_method: 'S256',
  });
  return `${X_AUTH_URL}?${q.toString()}`;
}

const basic = (c: PlatformCreds): string => `Basic ${Buffer.from(`${encodeURIComponent(c.clientId)}:${encodeURIComponent(c.clientSecret)}`).toString('base64')}`;

async function postForm(http: Http, url: string, form: Record<string, string>, auth?: string): Promise<{ status: number; body: Record<string, unknown> }> {
  let res: Response;
  try {
    res = await http(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...(auth ? { authorization: auth } : {}) }, body: new URLSearchParams(form).toString() });
  } catch {
    throw new SocialError('transient', 'The platform did not answer. Cue will try again.');
  }
  return { status: res.status, body: asRecord(await jsonOf(res)) };
}

/** A refused token call in plain words: a dead grant means reconnect; 5xx, 429 and no answer are worth retrying. */
export function lxTokenFailure(status: number, body: Record<string, unknown>): SocialError {
  const code = asString(body.error);
  const said = asString(body.error_description) || code;
  if (code === 'invalid_grant' || code === 'invalid_token' || (code === 'invalid_request' && /refresh|token was invalid|invalid token/i.test(said)) || status === 401) {
    return new SocialError('reconnect', 'Cue no longer has access to this account. Reconnect it in Settings > Publishing accounts.', status, code);
  }
  if (status >= 500 || status === 429 || status === 0) return new SocialError('transient', 'The platform did not answer. Cue will try again.', status, code);
  return new SocialError('fatal', said ? `The platform refused: ${said}` : 'The platform refused the sign-in.', status, code);
}

/** LinkedIn names the refresh lifetime refresh_token_expires_in; its scope list is comma separated, X's space separated. */
export function lxTokenSet(body: Record<string, unknown>, now: number, fallbackScopes: string[]): TokenSet {
  const access = asString(body.access_token);
  if (!access) throw new SocialError('fatal', 'The platform did not hand over access. Try connecting again.');
  const scopeRaw = asString(body.scope);
  const refreshIn = asNumber(body.refresh_token_expires_in);
  return {
    accessToken: access,
    refreshToken: asString(body.refresh_token) || undefined,
    expiresAt: new Date(now + Math.max(60, asNumber(body.expires_in) || 3600) * 1000),
    refreshExpiresAt: refreshIn ? new Date(now + refreshIn * 1000) : undefined,
    scopes: scopeRaw ? scopeRaw.split(/[ ,]+/).filter(Boolean) : fallbackScopes,
  };
}

export interface LxExchangeInput { creds: PlatformCreds; code: string; redirectUri: string; verifier?: string; now?: number; scopes?: string[] }

export async function lxExchangeCode(http: Http, p: LxPlatform, x: LxExchangeInput): Promise<TokenSet> {
  const r = p === 'linkedin'
    ? await postForm(http, LINKEDIN_TOKEN_URL, { grant_type: 'authorization_code', code: x.code, client_id: x.creds.clientId, client_secret: x.creds.clientSecret, redirect_uri: x.redirectUri })
    : await postForm(http, X_TOKEN_URL, { grant_type: 'authorization_code', code: x.code, redirect_uri: x.redirectUri, code_verifier: x.verifier ?? '', client_id: x.creds.clientId }, basic(x.creds));
  if (r.status !== 200 || r.body.error) throw lxTokenFailure(r.status, r.body);
  return lxTokenSet(r.body, x.now ?? Date.now(), lxScopes(p, x.creds, (x.scopes ?? []).includes(LINKEDIN_MEMBER_ANALYTICS)));
}

/** X rotates the refresh token on every refresh; LinkedIn keeps it (its lifetime does not reset). */
export async function lxRefresh(http: Http, p: LxPlatform, creds: PlatformCreds, refreshToken: string, now = Date.now()): Promise<TokenSet> {
  const r = p === 'linkedin'
    ? await postForm(http, LINKEDIN_TOKEN_URL, { grant_type: 'refresh_token', refresh_token: refreshToken, client_id: creds.clientId, client_secret: creds.clientSecret })
    : await postForm(http, X_TOKEN_URL, { grant_type: 'refresh_token', refresh_token: refreshToken, client_id: creds.clientId }, basic(creds));
  if (r.status !== 200 || r.body.error) throw lxTokenFailure(r.status, r.body);
  // No scope in the answer: [] so the account keeps the scopes it had (tokens.ts), instead of losing results.
  const set = lxTokenSet(r.body, now, []);
  return { ...set, refreshToken: set.refreshToken ?? refreshToken };
}

/** Best effort: false when the platform did not confirm. */
export async function lxRevoke(http: Http, p: LxPlatform, creds: PlatformCreds, token: string): Promise<boolean> {
  try {
    const r = p === 'linkedin'
      ? await postForm(http, LINKEDIN_REVOKE_URL, { client_id: creds.clientId, client_secret: creds.clientSecret, token })
      : await postForm(http, X_REVOKE_URL, { token, client_id: creds.clientId }, basic(creds));
    return r.status === 200;
  } catch {
    return false;
  }
}

/** Granted scopes cover reading results: X with tweet.read; LinkedIn with either analytics scope (member or Company Page). */
export const lxGrantsAnalytics = (p: LxPlatform, scopes: readonly string[]): boolean => (
  p === 'x' ? scopes.includes('tweet.read') : LINKEDIN_ANALYTICS_SCOPES.some((s) => scopes.includes(s)));

/** Connected without the permission Cue posts with: a plain sentence, else null. */
export function lxMissingScope(p: LxPlatform, scopes: string[]): string | null {
  if (p === 'linkedin') return scopes.includes('w_member_social') ? null : 'Allow Cue to post on your behalf when LinkedIn asks, then connect again.';
  return scopes.includes('tweet.write') && scopes.includes('media.write') ? null : 'Allow Cue to post and upload media when X asks, then connect again.';
}
