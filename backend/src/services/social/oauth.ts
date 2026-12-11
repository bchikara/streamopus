import { createHash, randomBytes } from 'crypto';
import type { PlatformCreds } from './config';
import { META_ANALYTICS_SCOPES, META_ENGAGE_SCOPES, META_SCOPES, metaAuthUrl, metaExchangeCode } from './metaOAuth';
import { isLx, LINKEDIN_ANALYTICS_SCOPES, LINKEDIN_SCOPES, lxAuthUrl, lxExchangeCode, lxGrantsAnalytics, lxMissingScope, lxRefresh, lxRevoke, X_SCOPES } from './oauthLx';
import { asNumber, asRecord, asString, isMetaPlatform, jsonOf, SocialError, type ConnectPurpose, type Http, type SocialPlatform, type TokenSet } from './types';

/**
 * OAuth for connecting a channel: the authorize address (with state, and
 * PKCE for Google), the code exchange, refresh and revoke, as plain REST
 * calls through an injected `Http`.
 *
 * Google (YouTube): authorization code + PKCE S256, offline access so a
 * refresh token comes back, prompt=consent so it comes back on a reconnect.
 * Scopes: youtube.upload (videos.insert, thumbnails.set) and youtube.readonly
 * (the channel's name, and a video's processing status).
 *
 * TikTok (Login Kit for Web): authorization code with state. TikTok's PKCE is
 * for its desktop and mobile kits (and hashes to hex, not base64url), so the
 * web flow relies on state, bound to the browser by a cookie (accounts.ts).
 * Scopes: user.info.basic (name, picture), video.upload (drafts to the
 * inbox), video.publish (direct posts).
 *
 * Twitch (authorization code with state, bound by the same cookie): for going
 * live, channel:read:stream_key (Get Stream Key) and channel:manage:broadcast
 * (Modify Channel Information: title, category). Scopes come per purpose
 * (scopesFor), so another feature adds its own purpose rather than a second
 * Twitch sign-in or token store.
 *
 * Going live on YouTube adds youtube.force-ssl (liveBroadcasts and
 * liveStreams insert/bind/transition; it also reads the channel).
 *
 * Instagram and Facebook (Facebook Login for Business) live in metaOAuth.ts,
 * LinkedIn and X in oauthLx.ts; the functions here hand them over, except the
 * Meta refresh (tokens.ts calls refreshMeta with the Page id) and revoke
 * (accounts.ts calls revokeMeta).
 *
 * Answering comments ('engage', services/engage/) always comes with
 * publishing (comments are read on the videos Cue posted): on YouTube it adds
 * youtube.force-ssl (commentThreads.list on the channel, comments.insert,
 * comments.setModerationStatus; the same scope going live uses), on
 * Instagram instagram_manage_comments, on a Facebook Page
 * pages_read_user_content and pages_manage_engagement. TikTok has no comment
 * API for apps like Cue, LinkedIn's needs a partner program and X's a paid
 * tier, so they have no 'engage' purpose.
 *
 * Post results ('analytics', services/social/metrics/) also come with
 * publishing: YouTube yt-analytics.readonly (watch time, average view
 * duration, shares, subscribers gained per video; views, likes and comments
 * come with youtube.readonly), TikTok video.list (a posted video's views,
 * likes, comments and shares), Instagram instagram_manage_insights (a
 * Reel's views, reach, shares, saves and watch time; likes and comments
 * come with publishing), a Facebook Page read_insights (video insights),
 * LinkedIn r_member_postAnalytics (+ r_organization_social for Company Page
 * posts; both need LinkedIn's approval, LINKEDIN_POST_ANALYTICS, oauthLx.ts),
 * X tweet.read (already part of publishing; what X returns depends on the
 * server's X API plan). Consent is per purpose: a connect asks only
 * for the purposes chosen (publishing by default), and Results offers a calm
 * "Allow results" link that asks for 'analytics' then. Accounts connected
 * before a purpose existed simply lack it (grants() is false), never an error.
 *
 * Stream alerts from Twitch ('alerts') use the same Twitch account and token
 * as going live: one Twitch app, one redirect URI. Twitch has no
 * include_granted_scopes, so a new token holds only what that connect asked
 * for; startConnect (accounts.ts) therefore re-asks for the purposes the
 * person's Twitch account already has, so adding alerts never drops live.
 *
 * Moderating the live chat ('moderate', services/streamChat/): YouTube
 * youtube.force-ssl (liveChatMessages.delete, liveChatBans.insert; the same
 * scope going live asks for, so an account connected for live already has
 * it), Twitch moderator:manage:banned_users and moderator:manage:chat_messages
 * (Helix Ban User and Delete Chat Messages). Asked for only when the host
 * presses "Allow moderation" in the studio's Stream chat.
 */

export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
export const TIKTOK_AUTH_URL = 'https://www.tiktok.com/v2/auth/authorize/';
export const TIKTOK_TOKEN_URL = 'https://open.tiktokapis.com/v2/oauth/token/';
export const TIKTOK_REVOKE_URL = 'https://open.tiktokapis.com/v2/oauth/revoke/';
export const TWITCH_AUTH_URL = 'https://id.twitch.tv/oauth2/authorize';
export const TWITCH_TOKEN_URL = 'https://id.twitch.tv/oauth2/token';
export const TWITCH_REVOKE_URL = 'https://id.twitch.tv/oauth2/revoke';

const YT = 'https://www.googleapis.com/auth/';
export const YT_FORCE_SSL = `${YT}youtube.force-ssl`;
export const YT_ANALYTICS = `${YT}yt-analytics.readonly`;
/** Twitch alerts (EventSub): follows (v2, the broadcaster as their own moderator), subscriptions and gifts, cheers; raids need none. */
export const TWITCH_ALERT_SCOPES = ['moderator:read:followers', 'channel:read:subscriptions', 'bits:read'];
/** Twitch chat moderation (Helix Ban User, Delete Chat Messages). */
export const TWITCH_MOD_SCOPES = ['moderator:manage:banned_users', 'moderator:manage:chat_messages'];

/** The scopes each purpose needs, per platform. A platform without a purpose cannot be connected for it. */
export const PURPOSE_SCOPES: Record<SocialPlatform, Partial<Record<ConnectPurpose, string[]>>> = {
  youtube: { publish: [`${YT}youtube.upload`, `${YT}youtube.readonly`], live: [YT_FORCE_SSL], engage: [YT_FORCE_SSL], analytics: [YT_ANALYTICS], moderate: [YT_FORCE_SSL] },
  tiktok: { publish: ['user.info.basic', 'video.upload', 'video.publish'], analytics: ['video.list'] },
  instagram: { publish: META_SCOPES.instagram, engage: META_ENGAGE_SCOPES.instagram, analytics: META_ANALYTICS_SCOPES.instagram },
  facebook: { publish: META_SCOPES.facebook, engage: META_ENGAGE_SCOPES.facebook, analytics: META_ANALYTICS_SCOPES.facebook },
  linkedin: { publish: LINKEDIN_SCOPES, analytics: LINKEDIN_ANALYTICS_SCOPES },
  x: { publish: X_SCOPES, analytics: ['tweet.read'] },
  twitch: { live: ['channel:read:stream_key', 'channel:manage:broadcast', 'channel:manage:schedule'], alerts: TWITCH_ALERT_SCOPES, moderate: TWITCH_MOD_SCOPES },
};

export const supports = (platform: SocialPlatform, purpose: ConnectPurpose): boolean => Boolean(PURPOSE_SCOPES[platform][purpose]);

/** The purposes a connect really asks for: answering comments and reading results always come with publishing. */
export const withImplied = (purposes: readonly ConnectPurpose[]): ConnectPurpose[] => (
  purposes.some((p) => p === 'engage' || p === 'analytics') && !purposes.includes('publish') ? ['publish', ...purposes] : [...purposes]);

/** Every scope the purposes need, once each. */
export function scopesFor(platform: SocialPlatform, purposes: readonly ConnectPurpose[]): string[] {
  return [...new Set(withImplied(purposes).flatMap((p) => PURPOSE_SCOPES[platform][p] ?? []))];
}

/** The platform's first purpose, for a connect that names none. */
export const defaultPurpose = (platform: SocialPlatform): ConnectPurpose => (platform === 'twitch' ? 'live' : 'publish');

/** Whether granted scopes cover a purpose (YouTube's full `youtube` scope covers live and comments too; readonly is optional). */
export function grants(platform: SocialPlatform, scopes: readonly string[], purpose: ConnectPurpose): boolean {
  const need = PURPOSE_SCOPES[platform][purpose];
  if (!need) return false;
  // Meta comments: only when the connect asked for them (the account's scopes list what was asked, metaOAuth.ts destinationTokens).
  if (isMetaPlatform(platform) && (purpose === 'engage' || purpose === 'analytics')) return need.every((x) => scopes.includes(x));
  // LinkedIn results: either analytics scope (member or Company Page); X: tweet.read.
  if (isLx(platform) && purpose === 'analytics') return lxGrantsAnalytics(platform, scopes);
  // TikTok results need video.list granted.
  if (platform === 'tiktok' && purpose === 'analytics') return need.every((x) => scopes.includes(x));
  // TikTok lets the person untick video.publish and still post drafts; its rules (postRules.ts) handle that.
  if (platform === 'tiktok' || isMetaPlatform(platform)) return true;
  // LinkedIn and X: their own rules for what may be left unticked (oauthLx.ts).
  if (isLx(platform)) return lxMissingScope(platform, [...scopes]) === null;
  const has = new Set(scopes);
  if (platform === 'youtube' && (purpose === 'live' || purpose === 'engage' || purpose === 'moderate') && has.has(`${YT}youtube`)) return true;
  // The Twitch schedule scope is optional: channels connected before it can still go live (scheduledStreams.ts says to reconnect).
  return need.filter((x) => !x.endsWith('youtube.readonly') && x !== 'channel:manage:schedule').every((x) => has.has(x));
}

/** Each platform's default scopes (publishing for YouTube and TikTok, going live for Twitch). */
export const SCOPES: Record<SocialPlatform, string[]> = {
  youtube: scopesFor('youtube', ['publish']), tiktok: scopesFor('tiktok', ['publish']), instagram: scopesFor('instagram', ['publish']),
  facebook: scopesFor('facebook', ['publish']), linkedin: scopesFor('linkedin', ['publish']), x: scopesFor('x', ['publish']), twitch: scopesFor('twitch', ['live']),
};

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

export interface AuthUrlInput { creds: PlatformCreds; redirectUri: string; state: string; challenge?: string; configId?: string; scopes?: string[] }

export function authUrl(platform: SocialPlatform, x: AuthUrlInput): string {
  if (isMetaPlatform(platform)) return metaAuthUrl(platform, x);
  if (isLx(platform)) return lxAuthUrl(platform, x);
  const scopes = x.scopes?.length ? x.scopes : SCOPES[platform];
  if (platform === 'youtube') {
    const q = new URLSearchParams({
      client_id: x.creds.clientId, redirect_uri: x.redirectUri, response_type: 'code', scope: scopes.join(' '),
      access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state: x.state,
      code_challenge: x.challenge ?? '', code_challenge_method: 'S256',
    });
    return `${GOOGLE_AUTH_URL}?${q.toString()}`;
  }
  if (platform === 'twitch') {
    // force_verify: a reconnect shows Twitch's screen again, so the person can switch channel.
    const q = new URLSearchParams({ client_id: x.creds.clientId, redirect_uri: x.redirectUri, response_type: 'code', scope: scopes.join(' '), state: x.state, force_verify: 'true' });
    return `${TWITCH_AUTH_URL}?${q.toString()}`;
  }
  const q = new URLSearchParams({ client_key: x.creds.clientId, redirect_uri: x.redirectUri, response_type: 'code', scope: scopes.join(','), state: x.state });
  return `${TIKTOK_AUTH_URL}?${q.toString()}`;
}

const FORM = { 'content-type': 'application/x-www-form-urlencoded' };

function tokenSet(body: Record<string, unknown>, now: number, fallbackScopes: string[]): TokenSet {
  const access = asString(body.access_token);
  if (!access) throw new SocialError('fatal', 'The platform did not hand over access. Try connecting again.');
  // Google and TikTok send scope as one string, Twitch as a list.
  const scopeList = Array.isArray(body.scope) ? body.scope.filter((x): x is string => typeof x === 'string') : null;
  const scopeRaw = scopeList ? scopeList.join(' ') : asString(body.scope);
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
function tokenFailure(status: number, body: Record<string, unknown>, refreshing = false): SocialError {
  const code = asString(body.error);
  const said = asString(body.error_description) || asString(asRecord(body.error).message) || asString(body.message) || code;
  // Twitch refuses a dead refresh token with 400 "Invalid refresh token".
  const deadRefresh = refreshing && status === 400 && /invalid refresh token/i.test(asString(body.message));
  if (code === 'invalid_grant' || code === 'invalid_token' || status === 401 || deadRefresh) {
    return new SocialError('reconnect', 'Cue no longer has access to this account. Reconnect it in Settings > Publishing accounts.', status, code);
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

export interface ExchangeInput { creds: PlatformCreds; code: string; redirectUri: string; verifier?: string; now?: number; scopes?: string[] }

/** Platforms whose token calls are made here (Meta, LinkedIn and X hand over to their own files first). */
type DirectPlatform = 'youtube' | 'tiktok' | 'twitch';
const TOKEN_URL: Record<DirectPlatform, string> = { youtube: GOOGLE_TOKEN_URL, tiktok: TIKTOK_TOKEN_URL, twitch: TWITCH_TOKEN_URL };
function tokenUrl(platform: SocialPlatform): string {
  if (platform === 'youtube' || platform === 'tiktok' || platform === 'twitch') return TOKEN_URL[platform];
  throw new SocialError('fatal', `No token address for ${platform}.`);
}
/** TikTok calls the client id client_key; Google and Twitch call it client_id. */
const clientFields = (platform: SocialPlatform, creds: PlatformCreds): Record<string, string> => (platform === 'tiktok'
  ? { client_key: creds.clientId, client_secret: creds.clientSecret }
  : { client_id: creds.clientId, client_secret: creds.clientSecret });

/** The code from the redirect, exchanged for tokens. */
export async function exchangeCode(http: Http, platform: SocialPlatform, x: ExchangeInput): Promise<TokenSet> {
  if (isMetaPlatform(platform)) {
    // The long-lived user token; the Page tokens that publish are read from it (metaConnect.ts).
    const user = await metaExchangeCode(http, x);
    return { accessToken: user.token, refreshToken: user.token, expiresAt: user.expiresAt, scopes: SCOPES[platform] };
  }
  if (isLx(platform)) return lxExchangeCode(http, platform, x);
  const form: Record<string, string> = {
    code: x.code, ...clientFields(platform, x.creds), redirect_uri: x.redirectUri, grant_type: 'authorization_code',
    ...(platform === 'youtube' ? { code_verifier: x.verifier ?? '' } : {}),
  };
  const r = await postForm(http, tokenUrl(platform), form);
  if (r.status !== 200 || r.body.error) throw tokenFailure(r.status, r.body);
  return tokenSet(r.body, x.now ?? Date.now(), x.scopes ?? SCOPES[platform]);
}

/** A new access token from the refresh token. Google keeps the old refresh token; TikTok and Twitch may hand a new one. */
export async function refreshTokens(http: Http, platform: SocialPlatform, creds: PlatformCreds, refreshToken: string, now = Date.now()): Promise<TokenSet> {
  if (isMetaPlatform(platform)) throw new SocialError('fatal', 'A Meta token is refreshed with its Page id (metaOAuth refreshMeta).');
  if (isLx(platform)) return lxRefresh(http, platform, creds, refreshToken, now);
  const form: Record<string, string> = { ...clientFields(platform, creds), refresh_token: refreshToken, grant_type: 'refresh_token' };
  const r = await postForm(http, tokenUrl(platform), form);
  if (r.status !== 200 || r.body.error) throw tokenFailure(r.status, r.body, true);
  const set = tokenSet(r.body, now, SCOPES[platform]);
  return { ...set, refreshToken: set.refreshToken ?? refreshToken };
}

/** Tells the platform to forget Cue's access. Best effort: false when it did not confirm. */
export async function revokeToken(http: Http, platform: SocialPlatform, creds: PlatformCreds, token: string): Promise<boolean> {
  if (isMetaPlatform(platform)) return false;
  if (isLx(platform)) return lxRevoke(http, platform, creds, token);
  try {
    const r = platform === 'youtube'
      ? await postForm(http, GOOGLE_REVOKE_URL, { token })
      : platform === 'twitch'
        ? await postForm(http, TWITCH_REVOKE_URL, { client_id: creds.clientId, token })
        : await postForm(http, TIKTOK_REVOKE_URL, { client_key: creds.clientId, client_secret: creds.clientSecret, token });
    return r.status === 200;
  } catch {
    return false;
  }
}

/** Refresh when the access token has under five minutes left. */
export const needsRefresh = (expiresAt: Date | undefined, now = Date.now()): boolean => !expiresAt || expiresAt.getTime() - now < 5 * 60_000;
