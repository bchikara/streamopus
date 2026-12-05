import type { Server } from 'socket.io';
import mongoose from 'mongoose';
import Session from '../models/Session';
import { logger } from '../utils/logger';
import { livekitConfig } from './livekitServer';
import { listLiveStreams, pushLiveState } from './liveStreams';
import { settleStreams } from './usage';
import { endBroadcastsOf } from './social/liveConnect';
import { refreshOverlay } from './overlayLink';

/**
 * Ending a session while it is on air (studio roles audit #4, 2026-12-04).
 * StreamYard's "End broadcast" and Restream's End stop every destination at
 * once; Cue's "End for everyone" does the same: the LiveKit egress of the
 * room is stopped, the YouTube broadcasts Cue opened are ended, the session's
 * live setup and the show state (ticker, lower third, countdown) are cleared,
 * and the stream renderer gets an ended stage (services/stageView.ts
 * roomMirror), so viewers never see a last "Live" frame with nobody in it.
 */

export interface EgressOps {
  /** The streams going out from the room; throws when LiveKit cannot be asked. */
  list: (room: string) => Promise<Array<{ egressId: string; active: boolean; starting?: boolean }>>;
  stop: (egressId: string) => Promise<unknown>;
}

async function stopWithLiveKit(egressId: string): Promise<unknown> {
  const { EgressClient } = await import('livekit-server-sdk');
  const { apiKey, apiSecret, host } = livekitConfig();
  return new EgressClient(host, apiKey, apiSecret).stopEgress(egressId);
}

export const liveKitEgress: EgressOps = { list: listLiveStreams, stop: stopWithLiveKit };

/** Stops every stream still going out from the session's room. Returns how many were stopped; never throws. */
export async function stopStreamsOf(sessionId: string, ops: EgressOps = liveKitEgress): Promise<number> {
  let streams: Awaited<ReturnType<EgressOps['list']>>;
  try {
    streams = await ops.list(sessionId);
  } catch (error) {
    logger.warn('Streams not listed at the end of the session', { sessionId, error: (error as Error).message });
    return 0;
  }
  let stopped = 0;
  for (const s of streams.filter((x) => x.active || x.starting)) {
    try {
      await ops.stop(s.egressId);
      stopped++;
    } catch (error) {
      logger.warn('Stream not stopped at the end of the session', { sessionId, egressId: s.egressId, error: (error as Error).message });
    }
  }
  return stopped;
}

/** Clears what the session put on air: its live setup and scene, the show state and slide positions. Returns the setup that was live. */
export async function clearOnAir(sessionId: string): Promise<string | null> {
  if (!mongoose.Types.ObjectId.isValid(sessionId)) return null;
  const before = await Session.findOneAndUpdate({ _id: sessionId }, { $unset: { live: 1, show: 1, slides: 1 } }, { new: false }).select('live').lean();
  return before?.live?.setupId ? String(before.live.setupId) : null;
}

/** Everything the end of a session does to what is on air. Called before the session is marked ended. */
export async function endOnAir(io: Server | null, sessionId: string, ops: EgressOps = liveKitEgress): Promise<{ stopped: number; setupId: string | null }> {
  const stopped = await stopStreamsOf(sessionId, ops);
  if (stopped > 0) {
    logger.info('Streams stopped because the session ended', { sessionId, stopped });
    void settleStreams().catch(() => undefined);
    if (io) void pushLiveState(io, sessionId);
  }
  await endBroadcastsOf(sessionId).catch((error: unknown) => logger.warn('Signed-in broadcasts not ended with the session', { sessionId, error: (error as Error).message }));
  const setupId = await clearOnAir(sessionId);
  return { stopped, setupId };
}

/** After the session is marked ended: the setup's overlay link pages go back to the setup at rest. */
export async function overlayAtRest(setupId: string | null): Promise<void> {
  if (setupId) await refreshOverlay(setupId);
}
