import mongoose from 'mongoose';
import {
  ALERT_SOURCE_PLATFORMS, AlertSourceConnection, type AlertSourcePlatform, type IAlertSourceConnection,
} from '../../../models/AlertSourceConnection';
import { SocialAccount } from '../../../models/SocialAccount';
import { logger } from '../../../utils/logger';
import { seal } from '../../../utils/secretBox';
import { isSetUp, socialConfig } from '../../social/config';
import { openToken } from '../../social/tokens';
import type { Http } from '../../social/types';
import { SourceAuthError, type SourceStatus } from './common';
import { isKofiToken, newHookId } from './kofi';
import { channelOfJwt } from './streamelements';
import { revokeTwitch } from './twitchAuth';
import { AlertSourceError, fetchHttp, twitchCreds, twitchSetUp } from './twitchConnect';

/**
 * A host's alert sources (Settings > Alert sources): what each platform
 * shows, pasting a token (Streamlabs, StreamElements, Ko-fi), choosing the
 * connected YouTube channel, the on/off switch, disconnecting (Twitch
 * tokens revoked first), and removal with the account. Tokens never leave
 * the server; the view says only name, state and, for Ko-fi, the webhook
 * address to paste into Ko-fi.
 */

type Id = mongoose.Types.ObjectId;
const oid = (v: string): Id => new mongoose.Types.ObjectId(v);

export const PLATFORM_LABEL: Record<AlertSourcePlatform, string> = {
  twitch: 'Twitch', youtube: 'YouTube', streamlabs: 'Streamlabs', streamelements: 'StreamElements', kofi: 'Ko-fi',
};

export interface SourceView {
  platform: AlertSourcePlatform;
  label: string;
  /** The server can use this platform (Twitch and YouTube need app credentials). */
  setUp: boolean;
  connected: boolean;
  enabled: boolean;
  name?: string;
  /** Saved state: 'reconnect' when the platform refused the token. */
  status?: 'connected' | 'reconnect';
  lastError?: string;
  connectedAt?: string;
  /** Ko-fi: the address to paste into Ko-fi > Settings > API > Webhooks. */
  webhookUrl?: string;
  /** While the host is live: what the source is doing right now. */
  live?: SourceStatus;
}

export function platformSetUp(p: AlertSourcePlatform): boolean {
  if (p === 'twitch') return twitchSetUp();
  if (p === 'youtube') return isSetUp(socialConfig(), 'youtube');
  return true;
}

export const kofiWebhookUrl = (hookId: string, requestBase: string): string =>
  `${socialConfig().publicApiUrl || requestBase.replace(/\/+$/, '')}/api/alert-sources/hooks/kofi/${hookId}`;

type Row = Pick<IAlertSourceConnection, 'platform' | 'enabled' | 'name' | 'status' | 'lastError' | 'connectedAt' | 'hookId'>;

export async function listSources(userId: string, requestBase: string, live: Partial<Record<AlertSourcePlatform, SourceStatus>>): Promise<SourceView[]> {
  const rows = await AlertSourceConnection.find({ userId: oid(userId) }).lean<Row[]>();
  const byPlatform = new Map(rows.map((r) => [r.platform, r]));
  return ALERT_SOURCE_PLATFORMS.map((p) => {
    const r = byPlatform.get(p);
    const base: SourceView = { platform: p, label: PLATFORM_LABEL[p], setUp: platformSetUp(p), connected: Boolean(r), enabled: r?.enabled ?? false };
    if (!r) return base;
    return {
      ...base, name: r.name, status: r.status, lastError: r.lastError, connectedAt: r.connectedAt.toISOString(),
      webhookUrl: p === 'kofi' && r.hookId ? kofiWebhookUrl(r.hookId, requestBase) : undefined, live: live[p],
    };
  });
}

/** Streamlabs socket token, StreamElements JWT or Ko-fi verification token, sealed onto the host's row. */
export async function saveToken(userId: string, platform: AlertSourcePlatform, tokenIn: unknown): Promise<void> {
  const token = typeof tokenIn === 'string' ? tokenIn.trim() : '';
  let name: string = PLATFORM_LABEL[platform];
  let externalId: string | undefined;
  if (platform === 'streamlabs') {
    if (!/^[A-Za-z0-9._-]{20,2000}$/.test(token)) throw new AlertSourceError('That does not look like a Streamlabs socket token. Copy it from Streamlabs > Settings > API settings > API tokens.');
  } else if (platform === 'streamelements') {
    externalId = channelOfJwt(token);
    if (!externalId) throw new AlertSourceError('That does not look like a StreamElements JWT token. Copy it from StreamElements > Account > Channels > Show secrets.');
    name = 'StreamElements';
  } else if (platform === 'kofi') {
    if (!isKofiToken(token)) throw new AlertSourceError('That does not look like a Ko-fi verification token. Copy it from Ko-fi > Settings > API > Webhooks > Advanced.');
  } else {
    throw new AlertSourceError('This source does not take a pasted token.');
  }
  const existing = await AlertSourceConnection.findOne({ userId: oid(userId), platform }).select('hookId').lean<{ hookId?: string }>();
  await AlertSourceConnection.findOneAndUpdate(
    { userId: oid(userId), platform },
    {
      $set: {
        name, accessSealed: seal(token, 'platform-tokens'), status: 'connected', enabled: true, connectedAt: new Date(),
        ...(externalId ? { externalId } : {}), ...(platform === 'kofi' ? { hookId: existing?.hookId ?? newHookId() } : {}),
      },
      $unset: { lastError: 1, refreshSealed: 1, expiresAt: 1 },
    },
    { upsert: true, setDefaultsOnInsert: true },
  );
}

/** YouTube alerts read the live chat of a YouTube channel this person connected (Connected accounts). */
export async function linkYouTube(userId: string, accountId?: unknown): Promise<string> {
  if (!platformSetUp('youtube')) throw new AlertSourceError('YouTube is not set up on this server yet.', 503, 'not-set-up');
  const filter: Record<string, unknown> = { userId: oid(userId), platform: 'youtube', status: 'connected' };
  if (typeof accountId === 'string' && mongoose.Types.ObjectId.isValid(accountId)) filter._id = oid(accountId);
  const acc = await SocialAccount.findOne(filter).sort({ connectedAt: 1 }).lean<{ _id: Id; name: string; externalId: string }>();
  if (!acc) throw new AlertSourceError('Connect your YouTube channel first in Settings > Connected accounts.', 409, 'youtube-not-connected');
  await AlertSourceConnection.findOneAndUpdate(
    { userId: oid(userId), platform: 'youtube' },
    { $set: { name: acc.name, externalId: acc.externalId, socialAccountId: acc._id, status: 'connected', enabled: true, connectedAt: new Date() }, $unset: { lastError: 1 } },
    { upsert: true, setDefaultsOnInsert: true },
  );
  return acc.name;
}

export async function setEnabled(userId: string, platform: AlertSourcePlatform, enabled: boolean): Promise<boolean> {
  const r = await AlertSourceConnection.updateOne({ userId: oid(userId), platform }, { $set: { enabled } });
  return r.matchedCount > 0;
}

/** Twitch: tokens revoked at Twitch first (best effort). Then the row goes. */
async function removeRow(row: IAlertSourceConnection, http: Http): Promise<void> {
  if (row.platform === 'twitch' && twitchSetUp()) {
    const sealed = row.refreshSealed ?? row.accessSealed;
    let plain = '';
    try { plain = sealed ? openToken(sealed) : ''; } catch { plain = ''; }
    if (plain && !(await revokeTwitch(http, twitchCreds(), plain))) logger.warn('Twitch did not confirm the revoke', { connectionId: String(row._id) });
  }
  await AlertSourceConnection.deleteOne({ _id: row._id });
}

export async function disconnectSource(userId: string, platform: AlertSourcePlatform, http: Http = fetchHttp): Promise<boolean> {
  const row = await AlertSourceConnection.findOne({ userId: oid(userId), platform }).select('+accessSealed +refreshSealed');
  if (!row) return false;
  await removeRow(row, http);
  return true;
}

/** Account deletion: every alert source of this person, Twitch revoked first. */
export async function removeAllSourcesOf(userId: string, http: Http = fetchHttp): Promise<number> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return 0;
  const rows = await AlertSourceConnection.find({ userId: oid(userId) }).select('+accessSealed +refreshSealed');
  for (const row of rows) await removeRow(row, http).catch((e: Error) => logger.warn('Alert source removal failed', { error: e.message }));
  return rows.length;
}

/** Sources the runner should start for this host. */
export async function runnableSources(hostId: string): Promise<Array<{ id: string; platform: AlertSourcePlatform }>> {
  if (!mongoose.Types.ObjectId.isValid(hostId)) return [];
  const rows = await AlertSourceConnection.find({ userId: oid(hostId), enabled: true, status: 'connected' }).select('platform').lean<Array<{ _id: Id; platform: AlertSourcePlatform }>>();
  return rows.filter((r) => platformSetUp(r.platform)).map((r) => ({ id: String(r._id), platform: r.platform }));
}

export async function markReconnect(connectionId: string, note: string): Promise<void> {
  await AlertSourceConnection.updateOne({ _id: connectionId }, { $set: { status: 'reconnect', lastError: note || 'Reconnect this source.' } });
}

/** The pasted token of a Streamlabs, StreamElements or Ko-fi row. */
export async function pastedToken(connectionId: string): Promise<string> {
  const row = await AlertSourceConnection.findById(connectionId).select('+accessSealed').lean<{ accessSealed?: string }>();
  if (!row?.accessSealed) throw new SourceAuthError('The token is missing. Paste it again in Settings > Alert sources.');
  return openToken(row.accessSealed);
}

/** The Ko-fi row a webhook address names: its owner and the verification token. */
export async function kofiHook(hookId: string): Promise<{ userId: string; token: string; enabled: boolean } | null> {
  const row = await AlertSourceConnection.findOne({ hookId, platform: 'kofi' }).select('+accessSealed').lean<{ userId: Id; accessSealed?: string; enabled: boolean; status: string }>();
  if (!row?.accessSealed) return null;
  return { userId: String(row.userId), token: openToken(row.accessSealed), enabled: row.enabled && row.status === 'connected' };
}

/** The connected YouTube channel behind a YouTube alert row. */
export async function youtubeAccountOf(connectionId: string): Promise<Id | null> {
  const row = await AlertSourceConnection.findById(connectionId).select('socialAccountId').lean<{ socialAccountId?: Id }>();
  return row?.socialAccountId ?? null;
}
