import { Request, Response } from 'express';
import { logger } from '../utils/logger';
import { findSessionRole } from '../services/sessionAccess';
import { openByToken, isStreaming } from '../services/webinarWatch';
import { ensureViewerRun, isCollecting, liveSnapshot, settleStale } from '../services/viewers/collector';
import { presence, PRESENT_MS } from '../services/viewers/presence';
import { ViewerStats } from '../models/ViewerStats';
import { testRunning } from './testStreamController';
import { CUE_TEST, CUE_WATCH } from '../utils/viewerStats';

/**
 * Viewer numbers (tracker ana-live-viewers): the studio's live count and the
 * per-stream recap on the session page (host and producers only), and the
 * pings of Cue's own players: the registrant watch page and the private test
 * stream in the Go live dialog.
 */

async function crewOf(roomName: unknown, userId: string | undefined) {
  const access = typeof roomName === 'string' && roomName.length < 100 ? await findSessionRole(roomName, userId) : null;
  return access && (access.role === 'host' || access.role === 'producer') ? access : null;
}

/** GET /api/livekit/viewers?roomName= — the count right now. */
export const getLiveViewers = async (req: Request, res: Response): Promise<void> => {
  try {
    const access = await crewOf((req.query as { roomName?: unknown }).roomName, req.user?.userId);
    if (!access) { res.status(403).json({ error: 'Only the host or a producer can see viewer numbers' }); return; }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ viewers: liveSnapshot(String(access.session._id)) });
  } catch (error) {
    logger.error('Live viewers read failed', error as Error);
    res.status(500).json({ error: 'Could not read the viewer count.' });
  }
};

/** GET /api/livekit/viewer-stats?sessionId= — viewer recap of each past stream (newest first). */
export const listViewerStats = async (req: Request, res: Response): Promise<void> => {
  try {
    const access = await crewOf((req.query as { sessionId?: unknown }).sessionId, req.user?.userId);
    if (!access) { res.status(403).json({ error: 'Only the host or a producer can see viewer numbers' }); return; }
    const sessionId = String(access.session._id);
    await settleStale(sessionId);
    const rows = await ViewerStats.find({ sessionId }).sort({ startedAt: -1 }).limit(20)
      .select('-_id startedAt endedAt dests').lean<Array<{ startedAt: Date; endedAt?: Date; dests: unknown[] }>>();
    res.json({ stats: rows.map((r) => ({ ...r, live: !r.endedAt })) });
  } catch (error) {
    logger.error('Viewer stats read failed', error as Error);
    res.status(500).json({ error: 'Could not load the viewer numbers.' });
  }
};

/** POST /api/livekit/viewers/test {roomName} — the test player in the Go live dialog is open. */
export const pingTestViewer = async (req: Request, res: Response): Promise<void> => {
  try {
    const roomName = (req.body as { roomName?: unknown })?.roomName;
    const access = await crewOf(roomName, req.user?.userId);
    if (!access) { res.status(403).json({ error: 'Only the host or a producer can watch the test' }); return; }
    const room = String(access.session._id);
    if (!testRunning(room)) { res.status(409).json({ error: 'No test stream is running.' }); return; }
    const now = Date.now();
    await presence().note(room, CUE_TEST, String(req.user?.userId), now);
    res.json({ watching: await presence().count(room, CUE_TEST, now), presentMs: PRESENT_MS });
  } catch (error) {
    logger.warn('Test viewer ping failed', { error: (error as Error).message });
    res.status(503).json({ error: 'Could not count viewers right now.' });
  }
};

/** POST /api/webinars/watch/:token/here — a registrant has the live show open on Cue's watch page. */
export const pingWatchViewer = async (req: Request, res: Response): Promise<void> => {
  try {
    const o = await openByToken(req.params.token);
    if (!o) { res.status(404).json({ success: false, message: 'This watch link does not work.' }); return; }
    const sessionId = String(o.session._id);
    res.setHeader('Cache-Control', 'no-store');
    if (!(await isStreaming(sessionId))) { res.json({ success: true, counted: false }); return; }
    await presence().note(sessionId, CUE_WATCH, String(o.r._id), Date.now());
    // After a server restart nobody may be counting yet: the first viewer starts it again.
    if (!isCollecting(sessionId)) void ensureViewerRun(sessionId, String(o.w.userId)).catch(() => undefined);
    res.json({ success: true, counted: true });
  } catch (error) {
    logger.warn('Watch viewer ping failed', { error: (error as Error).message });
    res.status(503).json({ success: false, message: 'Could not count you right now.' });
  }
};
