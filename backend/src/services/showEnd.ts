import type { Server } from 'socket.io';
import mongoose from 'mongoose';
import Session from '../models/Session';
import { logger } from '../utils/logger';
import { egressClient } from './livekitServer';
import { noteStoppedOnPurpose } from './streamHealth/persist';
import { stopRelaysOf } from './streamDelay';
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
  // Stopped on purpose: stream health reads it as ended, and delayed destinations play out their delay.
  await noteStoppedOnPurpose(egressId);
  const info = await (await egressClient()).stopEgress(egressId);
  void stopRelaysOf(egressId).catch(() => undefined);
  return info;
}

export const liveKitEgress: EgressOps = { list: listLiveStreams, stop: stopWithLiveKit };

/**
 * How long one LiveKit call may take at the end of a show. An unreachable
 * LiveKit used to hold "End for everyone" for about 7 s (studio leftovers #6);
 * the stop now runs beside the end, each call capped, and a stream that could
 * not be stopped is reported as an error so it can be stopped by hand.
 */
export const EGRESS_STOP_MS = 3000;

function capped<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`${what} took longer than ${ms} ms`)), ms); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** Stops every stream still going out from the session's room. Returns how many were stopped; never throws. */
export async function stopStreamsOf(sessionId: string, ops: EgressOps = liveKitEgress, timeoutMs = EGRESS_STOP_MS): Promise<number> {
  let streams: Awaited<ReturnType<EgressOps['list']>>;
  try {
    streams = await capped(ops.list(sessionId), timeoutMs, 'Listing the streams');
  } catch (error) {
    logger.error('Streams not stopped at the end of the session: LiveKit did not answer. Check the room for a stream still going out.', { sessionId, error: (error as Error).message });
    return 0;
  }
  const going = streams.filter((x) => x.active || x.starting);
  const results = await Promise.allSettled(going.map((s) => capped(Promise.resolve(ops.stop(s.egressId)), timeoutMs, 'Stopping the stream')));
  results.forEach((r, i) => {
    if (r.status === 'rejected') logger.error('Stream not stopped at the end of the session', { sessionId, egressId: going[i].egressId, error: (r.reason as Error)?.message ?? String(r.reason) });
  });
  return results.filter((r) => r.status === 'fulfilled').length;
}

/** Clears what the session put on air: its live setup and scene, the show state, slide positions and a producer's session-only scene edits. Returns the setup that was live. */
export async function clearOnAir(sessionId: string): Promise<string | null> {
  if (!mongoose.Types.ObjectId.isValid(sessionId)) return null;
  const before = await Session.findOneAndUpdate({ _id: sessionId }, { $unset: { live: 1, show: 1, slides: 1, sceneOverlay: 1 } }, { new: false }).select('live').lean();
  return before?.live?.setupId ? String(before.live.setupId) : null;
}

/** Stops the room's streams and the signed-in broadcasts; never throws. */
async function stopEverything(io: Server | null, sessionId: string, ops: EgressOps, timeoutMs: number): Promise<number> {
  const stopped = await stopStreamsOf(sessionId, ops, timeoutMs);
  if (stopped > 0) {
    logger.info('Streams stopped because the session ended', { sessionId, stopped });
    void settleStreams().catch(() => undefined);
    if (io) void pushLiveState(io, sessionId);
  }
  await endBroadcastsOf(sessionId).catch((error: unknown) => logger.error('Signed-in broadcasts not ended with the session', { sessionId, error: (error as Error).message }));
  return stopped;
}

/**
 * Everything the end of a session does to what is on air. Called before the
 * session is marked ended. The streams are stopped beside it (`streams`
 * settles with how many stopped), so the room hears the end at once even when
 * LiveKit does not answer.
 */
export async function endOnAir(io: Server | null, sessionId: string, ops: EgressOps = liveKitEgress, timeoutMs = EGRESS_STOP_MS): Promise<{ streams: Promise<number>; setupId: string | null }> {
  const streams = stopEverything(io, sessionId, ops, timeoutMs);
  const setupId = await clearOnAir(sessionId);
  return { streams, setupId };
}

/** After the session is marked ended: the setup's overlay link pages go back to the setup at rest. */
export async function overlayAtRest(setupId: string | null): Promise<void> {
  if (setupId) await refreshOverlay(setupId);
}
