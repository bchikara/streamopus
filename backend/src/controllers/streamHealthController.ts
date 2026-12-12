import { Request, Response } from 'express';
import { carryTarget } from '../services/liveTargets';
import { logger } from '../utils/logger';
import { findSessionRole } from '../services/sessionAccess';
import { livekitConfig } from '../services/livekitServer';
import { getIOSafe } from '../services/socketService';
import { pushLiveState } from '../services/liveStreams';
import { refuseStream } from '../services/usage';
import { addRendererSample, ensureWatching, healthSnapshot, retryDestination, watchStream } from '../services/streamHealth/monitor';
import { parseRendererSample } from '../utils/streamHealth/sample';
import { StreamReport } from '../models/StreamReport';
import { startCanvasEgress } from './livekitController';

/**
 * Stream health (tracker stream-health): the stream page reports how it is
 * drawing, the host and producers read the live state of each destination and
 * retry one, and the Library reads the reports of past streams.
 */

/** The room a stream page's token joins, when it is a hidden or recorder token signed by our LiveKit key. */
async function rendererRoom(token: unknown): Promise<string | null> {
  if (typeof token !== 'string' || token.length > 4096) return null;
  try {
    const { TokenVerifier } = await import('livekit-server-sdk');
    const { apiKey, apiSecret } = livekitConfig();
    const claims = await new TokenVerifier(apiKey, apiSecret).verify(token);
    const v = claims.video;
    return v?.roomJoin && v.room && (v.hidden || v.recorder) ? v.room : null;
  } catch {
    return null;
  }
}

/** POST /api/livekit/egress/health — one reading from the stream page, signed with its own egress token. */
export const reportRendererHealth = async (req: Request, res: Response): Promise<void> => {
  const body = req.body as { token?: unknown } | undefined;
  const room = await rendererRoom(body?.token);
  if (!room) { res.status(401).json({ error: 'Not a stream page' }); return; }
  const parsed = parseRendererSample(body, Date.now());
  if (!parsed) { res.status(400).json({ error: 'Readings must be numbers' }); return; }
  await addRendererSample(room, parsed.format, parsed.sample).catch((e: Error) => logger.warn('Renderer reading not kept', { error: e.message }));
  res.status(204).end();
};

async function crewOf(roomName: unknown, userId: string | undefined) {
  const access = typeof roomName === 'string' ? await findSessionRole(roomName, userId) : null;
  return access && (access.role === 'host' || access.role === 'producer') ? access : null;
}

/** GET /api/livekit/egress/health?roomName= — the live health of the session's stream (host and producers). */
export const getStreamHealth = async (req: Request, res: Response): Promise<void> => {
  try {
    const access = await crewOf((req.query as { roomName?: unknown }).roomName, req.user?.userId);
    if (!access) { res.status(403).json({ error: 'Only the host or a producer can see stream health' }); return; }
    const room = String(access.session._id);
    await ensureWatching(room);
    res.json({ health: healthSnapshot(room) });
  } catch (error) {
    logger.error('Stream health read failed', error as Error);
    res.status(500).json({ error: 'Could not check the stream.' });
  }
};

/** POST /api/livekit/egress/retry {roomName, destinationId} — "Retry this destination". */
export const retryStreamDestination = async (req: Request, res: Response): Promise<void> => {
  try {
    const { roomName, destinationId } = req.body as { roomName?: unknown; destinationId?: unknown };
    const access = await crewOf(roomName, req.user?.userId);
    if (!access) { res.status(403).json({ error: 'Only the host or a producer can change the stream' }); return; }
    if (typeof destinationId !== 'string' || destinationId.length > 200) { res.status(400).json({ error: 'destinationId is required' }); return; }
    const room = String(access.session._id);
    const out = await retryDestination(room, destinationId);
    if (out.ok === false) { res.status(out.status).json({ error: out.message }); return; }
    if (out.ok === 'restart') {
      const hostId = String(access.session.userId);
      const refused = await refuseStream(hostId);
      if (refused) { res.status(402).json({ error: refused, limit: 'stream' }); return; }
      const started = await startCanvasEgress(room, out.format, [out.url], hostId, out.quality);
      watchStream(room, started.egressId, out.format, [out.url], out.quality, [out.meta]);
      await carryTarget(out.fromEgressId, started.egressId, out.url).catch((e: Error) => logger.warn('Stream destination reference not carried', { error: e.message }));
      const io = getIOSafe();
      if (io) void pushLiveState(io, room);
    }
    res.json({ ok: true, health: healthSnapshot(room) });
  } catch (error) {
    logger.error('Stream destination retry failed', error as Error);
    res.status(500).json({ error: 'Could not retry that destination. Try again in a moment.' });
  }
};

/** GET /api/livekit/stream-reports?sessionId= — how past streams of a session went (Library session page). */
export const listStreamReports = async (req: Request, res: Response): Promise<void> => {
  try {
    const access = await crewOf((req.query as { sessionId?: unknown }).sessionId, req.user?.userId);
    if (!access) { res.status(403).json({ error: 'Only the host or a producer can see stream reports' }); return; }
    const reports = await StreamReport.find({ sessionId: String(access.session._id) }).sort({ startedAt: -1 }).limit(20)
      .select('-_id startedAt endedAt durationSec destinations worst output').lean();
    res.json({ reports });
  } catch (error) {
    logger.error('Stream reports read failed', error as Error);
    res.status(500).json({ error: 'Could not load the stream reports.' });
  }
};
