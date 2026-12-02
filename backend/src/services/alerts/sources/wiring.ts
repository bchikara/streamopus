import { env } from '../../../config/env';
import { ApiQuota } from '../../../models/SocialPost';
import { logger } from '../../../utils/logger';
import { listLiveStreams } from '../../liveStreams';
import { runTick } from '../../monitoring/jobs';
import { getIOSafe } from '../../socketService';
import { accountById, tokenDepsFor } from '../../social/accounts';
import { socialConfig } from '../../social/config';
import { uploadCost, type QuotaStore } from '../../social/quota';
import { mongoQuotaStore } from '../../social/quotaStore';
import { accessToken } from '../../social/tokens';
import { isSocialError } from '../../social/types';
import { forgetSeenAlerts, ingestPlatformAlert, registerAlertSource, alertSource, type PlatformSource } from '../sources';
import { nodeWs, realTimers, SourceAuthError } from './common';
import { markReconnect, pastedToken, runnableSources, youtubeAccountOf } from './connections';
import { streamElementsAdapter } from './streamelements';
import { streamlabsAdapter } from './streamlabs';
import { twitchAdapter } from './twitchEventSub';
import { fetchHttp, twitchCreds, twitchTokenFor } from './twitchConnect';
import { canSpend, exhausted, spend, type AlertBudget } from './youtubeBudget';
import { youtubeChatAdapter } from './youtubeLiveChat';
import { AlertSourceRunner } from './runner';

/**
 * The alert sources wired to the real world: adapters registered with real
 * sockets, fetch and the database; the runner started from Go live
 * (`alertSourcesLive`) and stopped when the stream is gone (`alertSourcesCheck`
 * after End, and a one-minute sweep for streams that ended any other way);
 * status pushed as socket `alerts:sources` to the studio and to the host's
 * own tabs (Settings).
 */

const ALERT_SWEEP_MS = 60_000;

const alertsQuota: QuotaStore = {
  used: async (day) => (await ApiQuota.findById(`youtube-alerts:${day}`).lean<{ units: number }>())?.units ?? 0,
  add: async (day, units) => {
    await ApiQuota.updateOne({ _id: `youtube-alerts:${day}` }, { $inc: { units }, $setOnInsert: { expiresAt: new Date(Date.now() + 3 * 86_400_000) } }, { upsert: true });
  },
  exhaust: async (day, limit) => {
    await ApiQuota.updateOne({ _id: `youtube-alerts:${day}` }, { $max: { units: limit }, $setOnInsert: { expiresAt: new Date(Date.now() + 3 * 86_400_000) } }, { upsert: true });
  },
};

function youtubeBudget(): AlertBudget {
  const yt = socialConfig().youtube;
  return { project: mongoQuotaStore, alerts: alertsQuota, projectLimit: yt.dailyQuota, alertsLimit: env.ALERT_YOUTUBE_DAILY_UNITS, reserve: uploadCost(yt.uploadUnits, true) };
}

/** A working token for the YouTube channel behind an alert row. */
async function youtubeToken(connectionId: string, force = false): Promise<string> {
  const socialId = await youtubeAccountOf(connectionId);
  const acc = socialId ? await accountById(socialId) : null;
  if (!acc || acc.status !== 'connected') throw new SourceAuthError('Your YouTube channel is not connected. Connect it in Settings > Publishing accounts.');
  try {
    return await accessToken(acc, tokenDepsFor(acc), force);
  } catch (error) {
    if (isSocialError(error) && error.kind === 'reconnect') throw new SourceAuthError(error.message);
    throw error;
  }
}

let registered = false;

export function registerAlertAdapters(): void {
  if (registered) return;
  registered = true;
  registerAlertSource(twitchAdapter({ ws: nodeWs, http: fetchHttp, timers: realTimers, clientId: twitchCreds().clientId, token: (id, force) => twitchTokenFor(id, force) }));
  registerAlertSource(streamlabsAdapter({ ws: nodeWs, timers: realTimers, token: pastedToken }));
  registerAlertSource(streamElementsAdapter({ ws: nodeWs, timers: realTimers, token: pastedToken }));
  registerAlertSource(youtubeChatAdapter({
    http: fetchHttp, timers: realTimers, token: youtubeToken, floorMs: env.ALERT_YOUTUBE_POLL_MS,
    canSpend: (units) => canSpend(youtubeBudget(), units),
    spend: (units) => spend(youtubeBudget(), units),
    exhausted: () => exhausted(youtubeBudget()),
  }));
}

function pushStatus(sessionId: string, hostId: string): void {
  const io = getIOSafe();
  if (!io || !runner) return;
  const sources = runner.statusOf(sessionId);
  io.to(`studio:${sessionId}`).emit('alerts:sources', { sessionId, sources });
  io.to(`user:${hostId}`).emit('alerts:sources', { sessionId, sources: runner.statusForHost(hostId) });
}

let runner: AlertSourceRunner | null = null;

export function alertSourceRunner(): AlertSourceRunner {
  if (!runner) {
    registerAlertAdapters();
    runner = new AlertSourceRunner({
      sources: runnableSources,
      adapter: (p: PlatformSource) => alertSource(p),
      webhook: (p) => p === 'kofi',
      ingest: ingestPlatformAlert,
      forget: forgetSeenAlerts,
      changed: pushStatus,
      refused: markReconnect,
    });
  }
  return runner;
}

/** Go live started: the host's sources start listening for this session. */
export function alertSourcesLive(sessionId: string, hostId: string): void {
  void alertSourceRunner().start(sessionId, hostId).catch((e: Error) => logger.warn('Alert sources not started', { sessionId, error: e.message }));
}

async function streamGone(sessionId: string): Promise<boolean> {
  const streams = await listLiveStreams(sessionId);
  return !streams.some((s) => s.active || s.starting);
}

/** A stream may have ended: stop the sources when nothing goes out any more. */
export async function alertSourcesCheck(sessionId: string): Promise<void> {
  const r = alertSourceRunner();
  if (!r.isRunning(sessionId)) return;
  if (await streamGone(sessionId)) r.stop(sessionId);
}

let sweep: NodeJS.Timeout | null = null;

/** Streams that end by failing or from the platform side are caught here within a minute. */
export function startAlertSourceSweep(): void {
  if (sweep) return;
  sweep = setInterval(() => {
    void runTick('alert-sources', async () => {
      for (const id of alertSourceRunner().sessionIds()) await alertSourcesCheck(id);
    });
  }, ALERT_SWEEP_MS);
  sweep.unref();
}
