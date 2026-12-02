import mongoose from 'mongoose';
import { env } from '../../../config/env';
import { AlertSourceConnection } from '../../../models/AlertSourceConnection';
import { accountById, connectPurposes, startConnect, tokenDepsFor } from '../../social/accounts';
import { grants } from '../../social/oauth';
import { accessToken } from '../../social/tokens';
import { isSocialError, type Http } from '../../social/types';
import { SourceAuthError } from './common';
import { comingSoon } from '../../../utils/comingSoon';
import type { TwitchCreds } from './twitchAuth';

/**
 * Twitch for alerts on the shared token store (services/social/): one Twitch
 * app (TWITCH_CLIENT_ID/SECRET), one redirect URI
 * (/api/social/oauth/twitch/callback), one SocialAccount per Twitch channel
 * with its purposes ('live', 'alerts', each asked for when wanted). The alert
 * row only points at that account (`socialAccountId`, twitchLink.ts);
 * `twitchTokenFor` hands the adapter the account's working token (refreshed
 * by the shared token code, a refused refresh marks the account "reconnect").
 */

export const fetchHttp: Http = (url, init) => fetch(url, { ...init, signal: init?.signal ?? AbortSignal.timeout(30_000) });

export const twitchCreds = (): TwitchCreds => ({ clientId: env.TWITCH_CLIENT_ID, clientSecret: env.TWITCH_CLIENT_SECRET });
export const twitchSetUp = (c: TwitchCreds = twitchCreds()): boolean => Boolean(c.clientId && c.clientSecret);

export class AlertSourceError extends Error {
  constructor(message: string, public status = 400, public code = '') { super(message); }
}

/** Starts the shared Twitch connect for alerts (it also keeps any going-live permission the account has). */
export async function startTwitchConnect(userId: string, requestBase: string): Promise<{ url: string; bind: string }> {
  if (!twitchSetUp()) throw new AlertSourceError(comingSoon('Twitch alerts', true), 503, 'not-set-up');
  return startConnect(userId, 'twitch', requestBase, undefined, connectPurposes('twitch', ['alerts']));
}

const RECONNECT = 'Twitch no longer lets Cue read your alerts. Reconnect Twitch in Settings > Alert sources.';

/** A working token and the broadcaster id for the adapter. Throws SourceAuthError when the host must connect (again). */
export async function twitchTokenFor(connectionId: string, force = false, http: Http = fetchHttp): Promise<{ token: string; userId: string }> {
  const row = await AlertSourceConnection.findById(connectionId).select('platform socialAccountId').lean<{ platform: string; socialAccountId?: mongoose.Types.ObjectId }>();
  if (!row || row.platform !== 'twitch' || !row.socialAccountId) throw new SourceAuthError('Twitch is not connected. Connect it in Settings > Alert sources.');
  const acc = await accountById(row.socialAccountId);
  if (!acc || acc.platform !== 'twitch') throw new SourceAuthError('That Twitch account was disconnected. Connect Twitch again in Settings > Alert sources.');
  if (acc.status === 'reconnect' || !grants('twitch', acc.scopes ?? [], 'alerts')) throw new SourceAuthError(RECONNECT);
  try {
    return { token: await accessToken(acc, tokenDepsFor(acc, http), force), userId: acc.externalId };
  } catch (error) {
    if (isSocialError(error) && (error.kind === 'reconnect' || error.kind === 'auth')) throw new SourceAuthError(RECONNECT);
    throw error;
  }
}
