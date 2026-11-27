import { canAfford, pacificDay, uploadCost, type QuotaStore } from '../social/quota';
import { YT_UNITS } from '../social/youtubeApi';
import { CUE_WATCH, destKey, type DestStatus } from '../../utils/viewerStats';
import type { PresenceStore } from './presence';

/**
 * Where a destination's concurrent-viewer count comes from (tracker
 * ana-live-viewers). One adapter per source:
 *
 * - Cue's own watch page: real people, counted from their pings
 *   (services/viewers/presence.ts), with distinct viewers too.
 * - YouTube: liveStreamingDetails.concurrentViewers of the broadcast
 *   (videos.list, 1 unit). Every read is charged to the same daily budget as
 *   uploads (services/social/quota.ts) and is skipped while the budget left
 *   would fall under RESERVE_UPLOADS uploads, so watching numbers never stops
 *   a publish.
 * - Twitch: Helix GET /streams viewer_count (no unit budget, a rate limit).
 * - Any other platform or a custom RTMP server: nothing to read.
 *
 * DESIGN ONLY for the platforms: no platform is called from here. The
 * platform adapters take their reader as a function; the default readers
 * answer "not connected" without any network call. Wiring a real reader
 * needs the connected account's broadcast/channel id (social-account-model)
 * and is an owner follow-up.
 */

export interface ViewerRead { status: DestStatus; n: number | null; unique?: number | null }

export interface ReadContext { sessionId: string; hostId: string; now: number }

export interface ViewerAdapter {
  key: string;
  label: string;
  /** How often this source is read; the collector skips ticks in between. */
  everyMs: number;
  read(ctx: ReadContext): Promise<ViewerRead>;
}

/** A platform's own reader: the number, or null when it has no live broadcast to read. */
export type PlatformReader = (ctx: ReadContext) => Promise<number | null>;

/** Uploads' worth of YouTube units the viewer reads always leave untouched. */
export const RESERVE_UPLOADS = 3;

export function cueWatchAdapter(store: PresenceStore): ViewerAdapter {
  return {
    key: CUE_WATCH, label: 'Cue watch page', everyMs: 30_000,
    async read({ sessionId, now }) {
      const [n, unique] = await Promise.all([store.count(sessionId, CUE_WATCH, now), store.unique(sessionId, CUE_WATCH)]);
      return { status: 'counting', n, unique };
    },
  };
}

export interface YoutubeViewerDeps {
  /** null: no account connected or no broadcast found (the default, no network). */
  reader: PlatformReader | null;
  quota: QuotaStore;
  dailyLimit: number;
  uploadUnits: number;
}

export function youtubeAdapter(d: YoutubeViewerDeps): ViewerAdapter {
  const cost = YT_UNITS.videosList;
  const reserve = RESERVE_UPLOADS * uploadCost(d.uploadUnits, true);
  return {
    key: 'youtube', label: 'YouTube', everyMs: 60_000,
    async read(ctx) {
      if (!d.reader) return { status: 'not-connected', n: null };
      // The read itself plus the uploads it must leave room for.
      const room = await canAfford(d.quota, d.dailyLimit, cost + reserve, ctx.now);
      if (!room.ok) return { status: 'quota', n: null };
      await d.quota.add(pacificDay(ctx.now), cost);
      const n = await d.reader(ctx);
      return n === null ? { status: 'not-connected', n: null } : { status: 'counting', n: Math.max(0, Math.round(n)) };
    },
  };
}

export function twitchAdapter(reader: PlatformReader | null): ViewerAdapter {
  return {
    key: 'twitch', label: 'Twitch', everyMs: 30_000,
    async read(ctx) {
      if (!reader) return { status: 'not-connected', n: null };
      const n = await reader(ctx);
      return n === null ? { status: 'not-connected', n: null } : { status: 'counting', n: Math.max(0, Math.round(n)) };
    },
  };
}

/** Platforms that publish a concurrent count but have no adapter yet, and custom servers that have none. */
const HAS_API = new Set(['facebook', 'linkedin', 'x', 'kick']);

export function silentAdapter(platform: string): ViewerAdapter {
  const key = destKey(platform);
  const status: DestStatus = HAS_API.has(key) ? 'not-connected' : 'unsupported';
  return { key, label: platform, everyMs: 30_000, read: async () => ({ status, n: null }) };
}

export interface AdapterSet { cue: ViewerAdapter; youtube: ViewerAdapter; twitch: ViewerAdapter }

/** The adapter for a platform name from services/liveView.ts platformOf. */
export function adapterFor(set: AdapterSet, platform: string): ViewerAdapter {
  const key = destKey(platform);
  if (key === 'youtube') return set.youtube;
  if (key === 'twitch') return set.twitch;
  return silentAdapter(platform);
}
