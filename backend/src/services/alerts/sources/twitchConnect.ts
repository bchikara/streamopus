import mongoose from 'mongoose';
import { env } from '../../../config/env';
import { AlertOAuthState, AlertSourceConnection } from '../../../models/AlertSourceConnection';
import { logger } from '../../../utils/logger';
import { hashToken, needsRefresh, randomToken } from '../../social/oauth';
import { socialConfig } from '../../social/config';
import { openToken, sealTokens } from '../../social/tokens';
import type { Http, TokenSet } from '../../social/types';
import { SourceAuthError } from './common';
import { exchangeTwitchCode, refreshTwitch, twitchAuthUrl, twitchUser, type TwitchCreds } from './twitchAuth';

/**
 * Connecting Twitch for alerts: the same safe shape as Connected accounts
 * (services/social/accounts.ts): 256-bit state and a browser-binding cookie,
 * only their SHA-256 stored, single use, 10 minutes; the callback swaps the
 * code, reads who connected, and stores the sealed tokens on the host's one
 * Twitch row. `twitchTokenFor` hands the adapter a working token, refreshing
 * under five minutes left or on demand; a refused refresh marks the row
 * "reconnect".
 */

const STATE_TTL_MS = 10 * 60_000;
export const fetchHttp: Http = (url, init) => fetch(url, { ...init, signal: init?.signal ?? AbortSignal.timeout(30_000) });

export const twitchCreds = (): TwitchCreds => ({ clientId: env.TWITCH_CLIENT_ID, clientSecret: env.TWITCH_CLIENT_SECRET });
export const twitchSetUp = (c: TwitchCreds = twitchCreds()): boolean => Boolean(c.clientId && c.clientSecret);

export function twitchRedirectUri(requestBase: string): string {
  const base = socialConfig().publicApiUrl || requestBase.replace(/\/+$/, '');
  return `${base}/api/alert-sources/oauth/twitch/callback`;
}

export class AlertSourceError extends Error {
  constructor(message: string, public status = 400, public code = '') { super(message); }
}

export async function startTwitchConnect(userId: string, requestBase: string): Promise<{ url: string; bind: string }> {
  const creds = twitchCreds();
  if (!twitchSetUp(creds)) throw new AlertSourceError('Twitch alerts are not set up on this server yet.', 503, 'not-set-up');
  const state = randomToken();
  const bind = randomToken();
  const redirectUri = twitchRedirectUri(requestBase);
  await AlertOAuthState.create({
    stateHash: hashToken(state), bindHash: hashToken(bind), userId: new mongoose.Types.ObjectId(userId),
    redirectUri, expiresAt: new Date(Date.now() + STATE_TTL_MS),
  });
  return { url: twitchAuthUrl(creds, redirectUri, state), bind };
}

export interface TwitchCallback { code?: string; state?: string; error?: string }
export type TwitchConnectResult = { ok: true; name: string; userId: string } | { ok: false; message: string };

async function saveTwitch(userId: mongoose.Types.ObjectId, tokens: TokenSet, who: { id: string; name: string }): Promise<void> {
  const sealed = sealTokens(tokens);
  await AlertSourceConnection.findOneAndUpdate(
    { userId, platform: 'twitch' },
    {
      $set: {
        externalId: who.id, name: who.name, scopes: sealed.scopes, accessSealed: sealed.accessSealed, expiresAt: sealed.expiresAt,
        status: 'connected', enabled: true, connectedAt: new Date(), ...(sealed.refreshSealed ? { refreshSealed: sealed.refreshSealed } : {}),
      },
      $unset: { lastError: 1 },
    },
    { upsert: true, setDefaultsOnInsert: true },
  );
}

/** Twitch sent the browser back: check state and browser, swap the code, store the row. */
export async function finishTwitchConnect(q: TwitchCallback, bindCookie: string | undefined, http: Http = fetchHttp): Promise<TwitchConnectResult> {
  if (!q.state) return { ok: false, message: 'Twitch did not send Cue back the right way. Try connecting again.' };
  const st = await AlertOAuthState.findOneAndDelete({ stateHash: hashToken(q.state) });
  if (!st || st.expiresAt.getTime() < Date.now()) return { ok: false, message: 'That connect link ran out. Try connecting again.' };
  if (!bindCookie || hashToken(bindCookie) !== st.bindHash) return { ok: false, message: 'Finish connecting in the same browser you started in.' };
  if (q.error) return { ok: false, message: q.error === 'access_denied' ? 'Twitch was not connected: access was not allowed.' : 'Twitch was not connected. Try again.' };
  if (!q.code) return { ok: false, message: 'Twitch did not send a sign-in code. Try connecting again.' };
  try {
    const creds = twitchCreds();
    const tokens = await exchangeTwitchCode(http, creds, q.code, st.redirectUri);
    const who = await twitchUser(http, creds.clientId, tokens.accessToken);
    await saveTwitch(st.userId, tokens, who);
    return { ok: true, name: who.name, userId: String(st.userId) };
  } catch (error) {
    logger.warn('Twitch alert connect failed', { error: (error as Error).message });
    return { ok: false, message: error instanceof SourceAuthError ? error.message : 'Twitch was not connected. Try again.' };
  }
}

/** A working token and the broadcaster id for the adapter. Throws SourceAuthError when the host must reconnect. */
export async function twitchTokenFor(connectionId: string, force = false, http: Http = fetchHttp): Promise<{ token: string; userId: string }> {
  const row = await AlertSourceConnection.findById(connectionId).select('+accessSealed +refreshSealed');
  if (!row || row.platform !== 'twitch' || !row.accessSealed || !row.externalId) throw new SourceAuthError('Twitch is not connected. Connect it in Settings > Alert sources.');
  if (!force && !needsRefresh(row.expiresAt)) return { token: openToken(row.accessSealed), userId: row.externalId };
  if (!row.refreshSealed) throw new SourceAuthError('Twitch no longer lets Cue read your alerts. Reconnect Twitch in Settings > Alert sources.');
  const fresh = await refreshTwitch(http, twitchCreds(), openToken(row.refreshSealed));
  const sealed = sealTokens(fresh);
  await AlertSourceConnection.updateOne({ _id: row._id }, { $set: { accessSealed: sealed.accessSealed, expiresAt: sealed.expiresAt, scopes: sealed.scopes, ...(sealed.refreshSealed ? { refreshSealed: sealed.refreshSealed } : {}) } });
  return { token: fresh.accessToken, userId: row.externalId };
}
