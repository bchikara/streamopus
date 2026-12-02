import type { PlatformCreds } from './config';
import { GRAPH, GRAPH_VERSION, graph } from './metaGraph';
import { asNumber, asRecord, asString, SocialError, type ConnectPurpose, type Http, type MetaPlatform, type TokenSet } from './types';

/**
 * Connecting Instagram professional accounts and Facebook Pages with
 * Facebook Login for Business (one Meta app for both):
 * 1. The Login dialog with state (bound to the browser by a cookie, like
 *    TikTok) and either the Login for Business configuration id or scopes.
 * 2. The code exchanged for a short-lived user token, then for a long-lived
 *    one (about 60 days).
 * 3. /me/accounts lists the Pages the person manages with a Page token each
 *    (a Page token taken from a long-lived user token does not expire) and
 *    the Instagram professional account linked to each Page.
 * Each Page (Facebook) or linked Instagram account becomes one connected
 * account: the Page token is the access token, the long-lived user token is
 * kept sealed as the "refresh" token, used once to take a fresh Page token
 * when Meta says the stored one stopped working.
 * Revoke uses the app token on DELETE /{user-id}/permissions, so it works
 * even after the user token ran out.
 */

export const META_DIALOG = `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth`;
export const META_TOKEN_URL = `${GRAPH}/oauth/access_token`;

// OWNER-CONFIRM: the permissions App Review must approve. business_management is needed when the Page sits in a Business portfolio.
export const META_SCOPES: Record<MetaPlatform, string[]> = {
  facebook: ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'business_management'],
  instagram: ['instagram_basic', 'instagram_content_publish', 'pages_show_list', 'pages_read_engagement', 'business_management'],
};

/** Reading, answering and hiding comments (services/engage/metaComments.ts), asked for only when the connect is for 'engage'. */
export const META_ENGAGE_SCOPES: Record<MetaPlatform, string[]> = {
  instagram: ['instagram_manage_comments'],
  facebook: ['pages_read_user_content', 'pages_manage_engagement'],
};

/**
 * Post results (services/social/metrics/instagramMetrics.ts, facebookMetrics.ts),
 * asked for only when the connect is for 'analytics'. Both need Meta App
 * Review (Advanced Access) before people outside the app's roles can grant them.
 * OWNER-CONFIRM: with META_CONFIG_ID, the Login for Business configuration must list these too.
 */
export const META_ANALYTICS_SCOPES: Record<MetaPlatform, string[]> = {
  instagram: ['instagram_manage_insights'],
  facebook: ['read_insights'],
};

/** What a Meta connect asks for: publishing, plus comment permissions for 'engage' and insights for 'analytics'. */
export const metaScopes = (platform: MetaPlatform, purposes: readonly ConnectPurpose[] = []): string[] => [
  ...META_SCOPES[platform],
  ...(purposes.includes('engage') ? META_ENGAGE_SCOPES[platform] : []),
  ...(purposes.includes('analytics') ? META_ANALYTICS_SCOPES[platform] : []),
];

/** A Page token taken from a long-lived user token has no end date; stored with a far one so it is never refreshed early. */
export const PAGE_TOKEN_TTL_MS = 10 * 365 * 86_400_000;

export function metaAuthUrl(platform: MetaPlatform, x: { creds: PlatformCreds; redirectUri: string; state: string; configId?: string; scopes?: string[] }): string {
  const q = new URLSearchParams({ client_id: x.creds.clientId, redirect_uri: x.redirectUri, state: x.state, response_type: 'code' });
  // OWNER-CONFIRM: with Login for Business the configuration (made in the app dashboard) replaces scope.
  // OWNER-CONFIRM: with a configuration, answering comments needs instagram_manage_comments / pages_read_user_content + pages_manage_engagement in it.
  if (x.configId) q.set('config_id', x.configId); else q.set('scope', (x.scopes?.length ? x.scopes : META_SCOPES[platform]).join(','));
  return `${META_DIALOG}?${q.toString()}`;
}

function tokenFailure(error: unknown): SocialError {
  if (error instanceof SocialError && (error.kind === 'auth' || error.reason.startsWith('100') || error.reason.startsWith('190'))) {
    return new SocialError('reconnect', 'Cue no longer has access to this account. Reconnect it in Settings > Publishing accounts.', error.status, error.reason);
  }
  return error instanceof SocialError ? error : new SocialError('transient', 'Meta did not answer. Cue will try again.');
}

async function tokenCall(http: Http, form: Record<string, string>): Promise<{ token: string; expiresIn: number }> {
  try {
    const r = await graph(http, META_TOKEN_URL, { form });
    const token = asString(r.body.access_token);
    if (!token) throw new SocialError('fatal', 'Meta did not hand over access. Try connecting again.');
    return { token, expiresIn: asNumber(r.body.expires_in) };
  } catch (error) {
    throw tokenFailure(error);
  }
}

/** Swaps a user token for a long-lived one (also how a long-lived one is extended while it still works). */
export async function longLivedUserToken(http: Http, creds: PlatformCreds, userToken: string, now = Date.now()): Promise<{ token: string; expiresAt: Date }> {
  const r = await tokenCall(http, { grant_type: 'fb_exchange_token', client_id: creds.clientId, client_secret: creds.clientSecret, fb_exchange_token: userToken });
  return { token: r.token, expiresAt: new Date(now + (r.expiresIn || 60 * 86_400) * 1000) };
}

/** The code from the redirect: short-lived user token, then long-lived. */
export async function metaExchangeCode(http: Http, x: { creds: PlatformCreds; code: string; redirectUri: string; now?: number }): Promise<{ token: string; expiresAt: Date }> {
  const short = await tokenCall(http, { client_id: x.creds.clientId, client_secret: x.creds.clientSecret, redirect_uri: x.redirectUri, code: x.code });
  return longLivedUserToken(http, x.creds, short.token, x.now);
}

/** One place to publish to, found from the person's Pages. */
export interface MetaDestination {
  platform: MetaPlatform;
  externalId: string;
  name: string;
  handle?: string;
  avatarUrl?: string;
  pageId: string;
  pageToken: string;
}

const PAGE_FIELDS = 'id,name,access_token,tasks,picture{url},instagram_business_account{id,username,name,profile_picture_url}';

/** The Meta user id (for revoke) and every Page / linked Instagram account usable for `platform`. */
export async function metaDestinations(http: Http, userToken: string, platform: MetaPlatform): Promise<{ metaUserId: string; list: MetaDestination[] }> {
  const me = await graph(http, `${GRAPH}/me?fields=id,name`, { token: userToken });
  const metaUserId = asString(me.body.id);
  if (!metaUserId) throw new SocialError('fatal', 'Meta did not say who signed in. Try connecting again.');
  const pages = await graph(http, `${GRAPH}/me/accounts?fields=${encodeURIComponent(PAGE_FIELDS)}&limit=100`, { token: userToken });
  const rows = Array.isArray(pages.body.data) ? pages.body.data.map(asRecord) : [];
  const list: MetaDestination[] = [];
  for (const p of rows) {
    const pageId = asString(p.id);
    const pageToken = asString(p.access_token);
    if (!pageId || !pageToken) continue;
    if (platform === 'facebook') {
      const tasks = Array.isArray(p.tasks) ? p.tasks : [];
      // OWNER-CONFIRM: CREATE_CONTENT is the Page task that allows posting videos and reels.
      if (tasks.length && !tasks.includes('CREATE_CONTENT')) continue;
      list.push({ platform, externalId: pageId, name: asString(p.name) || 'Facebook Page', avatarUrl: asString(asRecord(asRecord(p.picture).data).url) || undefined, pageId, pageToken });
      continue;
    }
    const ig = asRecord(p.instagram_business_account);
    if (!asString(ig.id)) continue;
    const username = asString(ig.username);
    list.push({ platform, externalId: asString(ig.id), name: asString(ig.name) || username || 'Instagram account', handle: username ? `@${username}` : undefined, avatarUrl: asString(ig.profile_picture_url) || undefined, pageId, pageToken });
  }
  return { metaUserId, list };
}

/** Tokens to store for one destination: the Page token, and the long-lived user token for re-deriving it. */
export function destinationTokens(d: MetaDestination, user: { token: string }, platform: MetaPlatform, now = Date.now(), purposes: readonly ConnectPurpose[] = []): TokenSet {
  return { accessToken: d.pageToken, refreshToken: user.token, expiresAt: new Date(now + PAGE_TOKEN_TTL_MS), scopes: metaScopes(platform, purposes) };
}

/**
 * Meta said the Page token stopped working: extend the user token (works
 * while it has not run out) and read the Page token again.
 */
export async function refreshMeta(http: Http, creds: PlatformCreds, userToken: string, pageId: string, now = Date.now()): Promise<TokenSet> {
  const user = await longLivedUserToken(http, creds, userToken, now);
  let pageToken = '';
  try {
    const r = await graph(http, `${GRAPH}/${encodeURIComponent(pageId)}?fields=access_token`, { token: user.token });
    pageToken = asString(r.body.access_token);
  } catch (error) {
    throw tokenFailure(error);
  }
  if (!pageToken) throw new SocialError('reconnect', 'Cue no longer has access to this Page. Reconnect it in Settings > Publishing accounts.');
  return { accessToken: pageToken, refreshToken: user.token, expiresAt: new Date(now + PAGE_TOKEN_TTL_MS), scopes: [] };
}

/** Tells Meta to forget Cue for this person (all of their Pages and Instagram accounts). Best effort. */
export async function revokeMeta(http: Http, creds: PlatformCreds, metaUserId: string): Promise<boolean> {
  try {
    const r = await graph(http, `${GRAPH}/${encodeURIComponent(metaUserId)}/permissions`, { method: 'DELETE', token: `${creds.clientId}|${creds.clientSecret}` });
    return r.body.success === true;
  } catch {
    return false;
  }
}
