import mongoose from 'mongoose';
import Webinar from '../../models/Webinar';
import { listLiveStreams } from '../liveStreams';
import { getIOSafe } from '../socketService';
import { noteWorker, noteWorkerIdle } from '../monitoring/jobs';
import { socialConfig } from '../social/config';
import { mongoQuotaStore } from '../social/quotaStore';
import { cueWatchAdapter, twitchAdapter, youtubeAdapter } from './adapters';
import { presence } from './presence';
import { mongoRunStore } from './runStore';
import type { CollectorDeps } from './collector';

/**
 * The collector's real wiring (kept out of collector.ts so checks never load
 * sockets or LiveKit). Platform readers are null: no platform API is called
 * until the owner connects accounts and a reader is written (adapters.ts).
 */
export function appCollectorDeps(): CollectorDeps {
  const yt = socialConfig().youtube;
  return {
    store: mongoRunStore,
    presence: presence(),
    adapters: {
      cue: cueWatchAdapter(presence()),
      youtube: youtubeAdapter({ reader: null, quota: mongoQuotaStore, dailyLimit: yt.dailyQuota, uploadUnits: yt.uploadUnits }),
      twitch: twitchAdapter(null),
    },
    async livePlatforms(sessionId) {
      try {
        const streams = (await listLiveStreams(sessionId)).filter((s) => s.active || s.starting);
        return [...new Set(streams.flatMap((s) => s.platforms ?? []))].filter((p): p is string => typeof p === 'string');
      } catch {
        return null;
      }
    },
    async hasWatchPage(sessionId) {
      if (!mongoose.Types.ObjectId.isValid(sessionId)) return false;
      return Boolean(await Webinar.exists({ sessionId: new mongoose.Types.ObjectId(sessionId) }));
    },
    push(payload) {
      getIOSafe()?.to(`studio:${payload.sessionId}:control`).emit('viewers', payload);
    },
    onTick: (ok, error) => noteWorker('live-viewers', ok, error),
    onIdle: (idle) => noteWorkerIdle('live-viewers', idle),
  };
}
