import type { Server } from 'socket.io';
import { logger } from '../utils/logger';
import { livekitConfig } from './livekitServer';
import { isTestStreamUrl } from '../controllers/testStreamController';
import { egressUnavailable, formatOfLayout, livePushes, platformOf, targetHost, type StreamState } from './liveView';

/**
 * What is actually going out from a session right now, read from LiveKit (the
 * one source of truth: the Go live panel and the studio's live chip both
 * derive from it), and the push that tells the room when it changes.
 */

/** StreamInfo_Status.FAILED in @livekit/protocol (not re-exported by the server SDK). */
const STREAM_FAILED = 2;
const WORKER_TIMEOUT_MS = 2500;

interface UpdateClient { updateStream: (id: string, add: string[], remove: string[]) => Promise<unknown> }

/** Does the egress worker behind this stream still answer? A timeout or "unavailable" means it is gone. */
export async function workerAnswers(client: UpdateClient, egressId: string): Promise<boolean> {
  const timeout = new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), WORKER_TIMEOUT_MS));
  try {
    const result = await Promise.race([client.updateStream(egressId, [], []).then(() => 'ok' as const), timeout]);
    return result === 'ok';
  } catch (error) {
    const status = (error as { status?: number }).status;
    return status !== 503 && status !== 408;
  }
}

const DOWN_LOG_MS = 10 * 60_000;
let downLoggedAt = 0;

/** Once every DOWN_LOG_MS per process, not on every poll of every open studio. */
function noteEgressDown(error: unknown, now = Date.now()): void {
  if (now - downLoggedAt < DOWN_LOG_MS) return;
  downLoggedAt = now;
  logger.warn('LiveKit has no egress available: streams read as none until it is back', { error: (error as Error)?.message });
}

export type EgressHealth = 'ok' | 'unavailable';

/** The streams going out, and whether LiveKit's egress could be asked at all. */
export async function liveStreamsOf(roomName: string): Promise<{ streams: StreamState[]; egress: EgressHealth }> {
  try {
    const streams = await listLiveStreams(roomName);
    downLoggedAt = 0;
    return { streams, egress: 'ok' };
  } catch (error) {
    if (!egressUnavailable(error)) throw error;
    noteEgressDown(error);
    return { streams: [], egress: 'unavailable' };
  }
}

/** The streams going out; throws when LiveKit cannot be asked (callers that act on "nothing is live" must not mistake an outage for it). */
export async function listLiveStreams(roomName: string): Promise<StreamState[]> {
  const { EgressClient, EgressStatus } = await import('livekit-server-sdk');
  const { apiKey, apiSecret, host } = livekitConfig();
  const client = new EgressClient(host, apiKey, apiSecret);
  // A private test (testStreamController) is not going out to anyone: never count it as live.
  const list = (await client.listEgress({ roomName, active: true }))
    .filter((e) => e.streamResults.length > 0 && !e.streamResults.every((r) => isTestStreamUrl(r.url)));
  // LiveKit can keep an egress "active" after its worker died (seen: 8 h after a restart), which would make the
  // studio say Live with nothing going out. Only a stream whose worker answers counts (a no-op update).
  const reachable = await Promise.all(list.map((e) => workerAnswers(client, e.egressId)));
  return list.map((e, i) => ({
    egressId: e.egressId,
    active: e.status === EgressStatus.EGRESS_ACTIVE && reachable[i],
    starting: e.status === EgressStatus.EGRESS_STARTING,
    destinations: e.streamResults.length,
    failing: e.streamResults.filter((r) => Number(r.status) === STREAM_FAILED).length,
    error: e.error || undefined,
    format: formatOfLayout(e.request.case === 'roomComposite' ? e.request.value.layout : undefined),
    targets: e.streamResults.map((r) => ({ host: targetHost(r.url), failing: Number(r.status) === STREAM_FAILED })),
    platforms: [...new Set(e.streamResults.map((r) => platformOf(r.url)))],
    startedAt: e.startedAt ? Number(BigInt(e.startedAt) / BigInt(1_000_000)) : undefined,
  }));
}

/**
 * Tell the room the stream changed (started, stopped, failed): the host and
 * producers get the details, guests only whether the show is live. Clients
 * keep their slow poll as a fallback, so a lost push only delays the chip.
 */
export async function pushLiveState(io: Server, sessionId: string): Promise<void> {
  try {
    const { crew, guests } = livePushes(sessionId, (await liveStreamsOf(sessionId)).streams);
    io.to(`studio:${sessionId}:control`).emit('live-state', crew);
    io.to(`studio:${sessionId}`).except(`studio:${sessionId}:control`).emit('live-state', guests);
  } catch (error) {
    logger.warn('Live state not pushed', { sessionId, error: (error as Error).message });
  }
}
