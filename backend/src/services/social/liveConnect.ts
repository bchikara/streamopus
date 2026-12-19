import mongoose from 'mongoose';
import Setup, { type ISetup, type ISetupDestination } from '../../models/Setup';
import { LiveBroadcast } from '../../models/LiveBroadcast';
import { logger } from '../../utils/logger';
import { accountById, accountForPublish, fetchHttp, tokenDepsFor } from './accounts';
import { setupWorkspaceId } from '../setupDestinations';
import { isSetUp, notSetUpMessage, socialConfig, type SocialConfig } from './config';
import { grants } from './oauth';
import { canAfford, pacificDay, type QuotaStore } from './quota';
import { mongoQuotaStore } from './quotaStore';
import { withToken } from './tokens';
import { TWITCH_INGEST, twitchSetChannel, twitchStreamKey } from './twitchApi';
import { PLATFORM_NAME, SocialError, isLivePlatform, type Http } from './types';
import { completeBroadcast, createBroadcast, ensureStream, LIVE_UNITS, YT_ENABLE_LIVE_HELP } from './youtubeLive';
import { bindScheduled } from './youtubeSchedule';
import { takeListing } from './scheduledStreams';

/**
 * Going live by signing in (tracker stream-oauth-connect). A setup
 * destination that names a connected account gets its ingest address and
 * key from the platform at go-live, on the server:
 *
 * - YouTube: the channel's reusable liveStream (made once, its id kept on
 *   the destination) plus a new liveBroadcast for this show with its title,
 *   description, privacy and made-for-kids, bound with auto start and stop.
 *   The broadcast is remembered (models/LiveBroadcast.ts) and ended when the
 *   show's stream stops or the session ends (endBroadcastsOf).
 * - Twitch: the channel's stream key, and its title and category set.
 *
 * The result is a plain url + key, kept on the server (the host's browser
 * gets a handle for it), so the egress streams it like a pasted key. A destination that cannot go live says why in plain
 * words (with YouTube's help page where one exists) and the others still go.
 */

export interface LiveMeta { title: string; description: string }

export type PrepareResult =
  | { destinationId: string; ok: true; url: string; streamKey: string; watchUrl?: string; note?: string; backupServer?: string }
  | { destinationId: string; ok: false; message: string; help?: string; reconnect?: boolean };

export interface LiveDeps { http: Http; cfg: SocialConfig; quota: QuotaStore; now: () => number }
export const liveDeps = (): LiveDeps => ({ http: fetchHttp, cfg: socialConfig(), quota: mongoQuotaStore, now: Date.now });

type Dest = ISetupDestination & { _id: mongoose.Types.ObjectId };
const destId = (d: ISetupDestination): string => String((d as Dest)._id);
const DAY = 86_400_000;

function failed(destinationId: string, error: unknown, what: string): PrepareResult {
  if (error instanceof SocialError) {
    return {
      destinationId, ok: false, message: error.message,
      ...(error.reason === 'liveStreamingNotEnabled' ? { help: YT_ENABLE_LIVE_HELP } : {}),
      ...(error.kind === 'reconnect' ? { reconnect: true } : {}),
    };
  }
  logger.warn('Signed-in go-live failed', { what, error: (error as Error).message });
  return { destinationId, ok: false, message: `${what} could not be set up. Try again, or use a stream key.` };
}

/**
 * `userId` is who goes live (recorded on the broadcast). `rightsOf` is whose
 * rights on the account are checked: the caller when they go live with it
 * themselves (POST /api/social/live/prepare, which hands their browser a
 * handle, services/liveTargets.ts), the setup's owner when a producer goes
 * live with the host's setup (services/hostSetups.ts). Either way the
 * address and key stay on the server.
 */
export interface Ctx { setup: ISetup; sessionId: string; userId: string; rightsOf: string; meta: LiveMeta }

/** The upcoming broadcast listed for this show ahead of time, bound to the stream; null: none, or YouTube no longer has it. */
async function scheduledBroadcast(http: Http, token: string, sessionId: string, d: Dest, streamId: string): Promise<{ broadcastId: string; watchUrl: string; title: string } | null> {
  const listing = await takeListing(sessionId, destId(d));
  if (!listing?.remoteId || listing.platform !== 'youtube') return null;
  if ((await bindScheduled(http, token, listing.remoteId, streamId)) === 'gone') return null;
  return { broadcastId: listing.remoteId, watchUrl: listing.watchUrl || `https://www.youtube.com/watch?v=${listing.remoteId}`, title: listing.title };
}

async function prepareYoutube(ctx: Ctx, d: Dest, acc: NonNullable<Awaited<ReturnType<typeof accountById>>>, deps: LiveDeps): Promise<PrepareResult> {
  const id = destId(d);
  const afford = await canAfford(deps.quota, deps.cfg.youtube.dailyQuota, LIVE_UNITS.prepare + LIVE_UNITS.newStream, deps.now());
  if (!afford.ok) return { destinationId: id, ok: false, message: "YouTube's daily limit for Cue is used up. Use a stream key for YouTube today." };
  const day = pacificDay(deps.now());
  try {
    const made = await withToken(acc, tokenDepsFor(acc, deps.http, deps.cfg), async (t) => {
      const ingest = await ensureStream(deps.http, t, d.live?.ytStreamId);
      const listed = await scheduledBroadcast(deps.http, t, ctx.sessionId, d, ingest.streamId);
      const b = listed ?? await createBroadcast(deps.http, t, ingest.streamId, {
        title: ctx.meta.title, description: ctx.meta.description, privacy: d.live?.privacy ?? 'public', madeForKids: d.live?.madeForKids ?? false, now: deps.now(),
      });
      return { ingest, b, title: listed?.title ?? ctx.meta.title };
    });
    await deps.quota.add(day, LIVE_UNITS.prepare + (made.ingest.created ? LIVE_UNITS.newStream : 0));
    if (made.ingest.created) {
      await Setup.updateOne({ _id: ctx.setup._id, 'destinations._id': d._id }, { $set: { 'destinations.$.live.ytStreamId': made.ingest.streamId } });
    }
    await LiveBroadcast.create({
      sessionId: ctx.sessionId, accountId: acc._id, userId: ctx.userId, platform: 'youtube', broadcastId: made.b.broadcastId,
      title: made.title.slice(0, 100), watchUrl: made.b.watchUrl, purgeAt: new Date(deps.now() + 30 * DAY),
    });
    return { destinationId: id, ok: true, url: made.ingest.url, streamKey: made.ingest.key, watchUrl: made.b.watchUrl, ...(made.ingest.backup ? { backupServer: made.ingest.backup } : {}) };
  } catch (error) {
    if (error instanceof SocialError && error.kind === 'quota') await deps.quota.exhaust(day, deps.cfg.youtube.dailyQuota);
    return failed(id, error, 'YouTube');
  }
}

async function prepareTwitch(ctx: Ctx, d: Dest, acc: NonNullable<Awaited<ReturnType<typeof accountById>>>, deps: LiveDeps): Promise<PrepareResult> {
  const id = destId(d);
  const clientId = deps.cfg.twitch.clientId;
  try {
    // A listing set ahead (scheduledStreams.ts) carries this destination's own title.
    const listing = await takeListing(ctx.sessionId, id);
    return await withToken(acc, tokenDepsFor(acc, deps.http, deps.cfg), async (t) => {
      const key = await twitchStreamKey(deps.http, clientId, t, acc.externalId);
      let note: string | undefined;
      try {
        await twitchSetChannel(deps.http, clientId, t, acc.externalId, { title: listing?.title || ctx.meta.title, categoryId: d.live?.categoryId });
      } catch (error) {
        // The key works without the title: go live, and say the title did not take.
        if (!(error instanceof SocialError) || error.kind === 'auth') throw error;
        note = `The title or category was not changed on Twitch. ${error.message}`;
      }
      return { destinationId: id, ok: true as const, url: TWITCH_INGEST, streamKey: key, watchUrl: acc.handle ? `https://www.twitch.tv/${acc.handle}` : undefined, ...(note ? { note } : {}) };
    });
  } catch (error) {
    return failed(id, error, 'Twitch');
  }
}

/** One signed-in destination of a setup, turned into an ingest address and key (or a plain reason it cannot go live). */
export async function prepareDestination(ctx: Ctx, d: ISetupDestination, deps: LiveDeps = liveDeps()): Promise<PrepareResult> {
  const id = destId(d);
  const platform = d.platform;
  if (!d.accountId || !isLivePlatform(platform)) return { destinationId: id, ok: false, message: 'This destination uses a stream key.' };
  const name = PLATFORM_NAME[platform];
  if (!isSetUp(deps.cfg, platform)) return { destinationId: id, ok: false, message: notSetUpMessage(platform, 'live') };
  const acc = await accountForPublish(ctx.rightsOf, String(d.accountId));
  if (!acc || acc.platform !== platform) return { destinationId: id, ok: false, message: `The ${name} account in this setup is no longer connected, or you may not use it. Pick one again in Setups.` };
  // The account must be connected to the setup's own workspace (a setup copied or moved elsewhere must not stream through it).
  if (String(acc.workspaceId) !== (await setupWorkspaceId(ctx.setup))) {
    return { destinationId: id, ok: false, message: `The ${name} account in this setup belongs to another workspace. Pick one connected to this workspace in Setups.` };
  }
  if (acc.status === 'reconnect') return { destinationId: id, ok: false, message: acc.lastError || `Reconnect ${acc.name} in Settings > Publishing accounts.`, reconnect: true };
  if (!grants(platform, acc.scopes ?? [], 'live')) {
    return { destinationId: id, ok: false, message: `Cue may not go live on ${acc.name} yet. Reconnect it and allow live streaming.`, reconnect: true };
  }
  return platform === 'youtube' ? prepareYoutube(ctx, d as Dest, acc, deps) : prepareTwitch(ctx, d as Dest, acc, deps);
}

/** Title and description from the request, else the show's name; trimmed to what the platforms take. */
export function liveMeta(raw: unknown, fallbackTitle: string): LiveMeta {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const title = (typeof r.title === 'string' && r.title.trim() ? r.title : fallbackTitle).trim().slice(0, 140) || 'Live on Cue';
  const description = typeof r.description === 'string' ? r.description.trim().slice(0, 5000) : '';
  return { title, description };
}

/**
 * Ends every broadcast Cue opened for this session on YouTube. Safe to call
 * more than once: each row is claimed before it is ended.
 */
export async function endBroadcastsOf(sessionId: string, deps: LiveDeps = liveDeps()): Promise<number> {
  if (!mongoose.Types.ObjectId.isValid(sessionId)) return 0;
  let ended = 0;
  for (;;) {
    const row = await LiveBroadcast.findOneAndUpdate(
      { sessionId, status: 'open' },
      { $set: { status: 'ended', endedAt: new Date(deps.now()), purgeAt: new Date(deps.now() + 30 * DAY) } },
      { new: true },
    );
    if (!row) return ended;
    ended++;
    try {
      const acc = await accountById(row.accountId);
      if (!acc || !isSetUp(deps.cfg, 'youtube')) throw new SocialError('fatal', 'The YouTube account is no longer connected; YouTube ends the stream on its own when the picture stops.');
      await withToken(acc, tokenDepsFor(acc, deps.http, deps.cfg), (t) => completeBroadcast(deps.http, t, row.broadcastId));
      await deps.quota.add(pacificDay(deps.now()), LIVE_UNITS.end);
    } catch (error) {
      const message = error instanceof SocialError ? error.message : 'Ending the broadcast on YouTube failed.';
      await LiveBroadcast.updateOne({ _id: row._id }, { $set: { endError: message } });
      logger.warn('YouTube broadcast not ended', { sessionId, error: (error as Error).message });
    }
  }
}
