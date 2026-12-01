import { asNumber, asRecord, asString, jsonOf, type Http, type TokenSet } from '../../social/types';
import { SourceAuthError } from './common';

/**
 * Twitch OAuth for alert sources (authorization code grant, plain REST
 * through an injected `Http`). Scopes are the least EventSub needs:
 * moderator:read:followers (channel.follow v2, the broadcaster is their own
 * moderator), channel:read:subscriptions (subscribe, gift, resub message),
 * bits:read (cheer). channel.raid needs none.
 * OWNER-CONFIRM: endpoints and scopes as documented at dev.twitch.tv
 * (authentication, eventsub subscription types) on 2026-11-27.
 */

export const TWITCH_AUTH_URL = 'https://id.twitch.tv/oauth2/authorize';
export const TWITCH_TOKEN_URL = 'https://id.twitch.tv/oauth2/token';
export const TWITCH_REVOKE_URL = 'https://id.twitch.tv/oauth2/revoke';
export const TWITCH_USERS_URL = 'https://api.twitch.tv/helix/users';
export const TWITCH_SCOPES = ['moderator:read:followers', 'channel:read:subscriptions', 'bits:read'];

export interface TwitchCreds { clientId: string; clientSecret: string }

export function twitchAuthUrl(creds: TwitchCreds, redirectUri: string, state: string): string {
  const q = new URLSearchParams({ client_id: creds.clientId, redirect_uri: redirectUri, response_type: 'code', scope: TWITCH_SCOPES.join(' '), state, force_verify: 'true' });
  return `${TWITCH_AUTH_URL}?${q.toString()}`;
}

const FORM = { 'content-type': 'application/x-www-form-urlencoded' };

async function postForm(http: Http, url: string, form: Record<string, string>): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await http(url, { method: 'POST', headers: FORM, body: new URLSearchParams(form).toString() });
  return { status: res.status, body: asRecord(await jsonOf(res)) };
}

function tokenSetOf(body: Record<string, unknown>, now: number): TokenSet {
  const access = asString(body.access_token);
  if (!access) throw new Error('Twitch did not hand over access.');
  const scope = Array.isArray(body.scope) ? body.scope.filter((s): s is string => typeof s === 'string') : TWITCH_SCOPES;
  return { accessToken: access, refreshToken: asString(body.refresh_token) || undefined, expiresAt: new Date(now + Math.max(60, asNumber(body.expires_in) || 3600) * 1000), scopes: scope };
}

export async function exchangeTwitchCode(http: Http, creds: TwitchCreds, code: string, redirectUri: string, now = Date.now()): Promise<TokenSet> {
  const r = await postForm(http, TWITCH_TOKEN_URL, { client_id: creds.clientId, client_secret: creds.clientSecret, code, grant_type: 'authorization_code', redirect_uri: redirectUri });
  if (r.status !== 200) throw new Error(asString(r.body.message) || 'Twitch refused the sign-in.');
  return tokenSetOf(r.body, now);
}

/** A fresh access token; a refused refresh (400/401) means the host must connect again. */
export async function refreshTwitch(http: Http, creds: TwitchCreds, refreshToken: string, now = Date.now()): Promise<TokenSet> {
  const r = await postForm(http, TWITCH_TOKEN_URL, { client_id: creds.clientId, client_secret: creds.clientSecret, grant_type: 'refresh_token', refresh_token: refreshToken });
  if (r.status === 400 || r.status === 401) throw new SourceAuthError('Twitch no longer lets Cue read your alerts. Reconnect Twitch in Settings > Alert sources.');
  if (r.status !== 200) throw new Error(`Twitch token refresh answered ${r.status}`);
  const set = tokenSetOf(r.body, now);
  return { ...set, refreshToken: set.refreshToken ?? refreshToken };
}

/** Best effort: false when Twitch did not confirm. */
export async function revokeTwitch(http: Http, creds: TwitchCreds, token: string): Promise<boolean> {
  try {
    return (await postForm(http, TWITCH_REVOKE_URL, { client_id: creds.clientId, token })).status === 200;
  } catch {
    return false;
  }
}

export const helixHeaders = (clientId: string, token: string): Record<string, string> => ({ authorization: `Bearer ${token}`, 'client-id': clientId });

/** Who connected: the broadcaster's user id and display name. */
export async function twitchUser(http: Http, clientId: string, token: string): Promise<{ id: string; name: string }> {
  const res = await http(TWITCH_USERS_URL, { headers: helixHeaders(clientId, token) });
  if (res.status === 401) throw new SourceAuthError('Twitch refused the sign-in. Connect Twitch again.');
  const first = asRecord((asRecord(await jsonOf(res)).data as unknown[] | undefined)?.[0]);
  const id = asString(first.id);
  if (!id) throw new Error('Twitch did not say who you are.');
  return { id, name: asString(first.display_name) || asString(first.login) || 'Twitch' };
}
