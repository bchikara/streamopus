import { env } from '../../config/env';
import { ApiQuota } from '../../models/SocialPost';
import { accountById, fetchHttp, tokenDepsFor } from '../social/accounts';
import { socialConfig } from '../social/config';
import { uploadCost, type QuotaStore } from '../social/quota';
import { mongoQuotaStore } from '../social/quotaStore';
import { accessToken } from '../social/tokens';
import { isSocialError } from '../social/types';
import { SourceAuthError } from '../alerts/sources/common';
import { INSTANCE_ID, redisLeaseStore } from '../streamChat/lease';
import { redisChatBus } from './bus';
import { createYoutubeChatHub, type YoutubeChatHub } from './hub';
import { defaultPace, type ReaderBudget } from './policy';
import { SharedChatReader } from './reader';
import type { YtChatConsumer } from './types';

/**
 * The shared YouTube chat reader wired to the real world: fetch, the
 * channel's token, the Mongo quota counters, Redis for the lease and the
 * bus. The stream chat (streamChat/connections.ts) and the YouTube alert
 * source (alerts/sources/wiring.ts) both subscribe here.
 */

const keepFor = () => new Date(Date.now() + 3 * 86_400_000);

/** What the alert source spent today (`youtube-alerts:<PT day>`), against ALERT_YOUTUBE_DAILY_UNITS. */
export const alertsQuotaStore: QuotaStore = {
  used: async (day) => (await ApiQuota.findById(`youtube-alerts:${day}`).lean<{ units: number }>())?.units ?? 0,
  add: async (day, units) => { await ApiQuota.updateOne({ _id: `youtube-alerts:${day}` }, { $inc: { units }, $setOnInsert: { expiresAt: keepFor() } }, { upsert: true }); },
  exhaust: async (day, limit) => { await ApiQuota.updateOne({ _id: `youtube-alerts:${day}` }, { $max: { units: limit }, $setOnInsert: { expiresAt: keepFor() } }, { upsert: true }); },
};

export function readerBudget(): ReaderBudget {
  const yt = socialConfig().youtube;
  // Two uploads' worth always kept: reading chat never costs the owner a publish.
  return { project: mongoQuotaStore, alerts: alertsQuotaStore, projectLimit: yt.dailyQuota, alertsLimit: env.ALERT_YOUTUBE_DAILY_UNITS, reserve: 2 * uploadCost(yt.uploadUnits, true) };
}

/** A token is reused for 4 minutes (accessToken hands out ones with at least 5 left), so a 5-second chat pace does not read the account each time. */
const TOKEN_REUSE_MS = 4 * 60_000;
const tokens = new Map<string, { token: string; until: number }>();

export async function channelToken(accountId: string, force = false): Promise<string> {
  const hit = tokens.get(accountId);
  if (!force && hit && hit.until > Date.now()) return hit.token;
  tokens.delete(accountId);
  const acc = await accountById(accountId);
  if (!acc || acc.status !== 'connected') throw new SourceAuthError('Your YouTube channel is not connected. Connect it in Settings > Publishing accounts.');
  try {
    const token = await accessToken(acc, tokenDepsFor(acc), force);
    tokens.set(accountId, { token, until: Date.now() + TOKEN_REUSE_MS });
    return token;
  } catch (error) {
    if (isSocialError(error) && error.kind === 'reconnect') throw new SourceAuthError(error.message);
    throw error;
  }
}

const later = (ms: number, run: () => void): (() => void) => {
  const t = setTimeout(run, ms);
  t.unref?.();
  return () => clearTimeout(t);
};

let hub: YoutubeChatHub | null = null;

export function youtubeChatHub(): YoutubeChatHub {
  if (!hub) {
    const budget = readerBudget();
    hub = createYoutubeChatHub({
      instance: INSTANCE_ID, bus: redisChatBus(), leases: redisLeaseStore(), later,
      makeReader: (accountId, io) => new SharedChatReader({
        ...io, accountId, http: fetchHttp, token: channelToken, budget, pace: defaultPace(env.ALERT_YOUTUBE_POLL_MS), now: Date.now, wait: later,
      }),
    });
  }
  return hub;
}

export const subscribeYoutubeChat = (c: YtChatConsumer): (() => void) => youtubeChatHub().subscribe(c);
