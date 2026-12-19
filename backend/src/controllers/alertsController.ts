import crypto from 'crypto';
import { Request, Response } from 'express';
import { findSessionRole } from '../services/sessionAccess';
import { alertQueue } from '../services/alerts/alertPipeline';
import { speechClip } from '../services/alerts/readAloud';
import { alertSourceRunner } from '../services/alerts/sources/wiring';
import { parseTestAlert } from '../utils/alertEvent';
import { canReadShow, canRunShow } from '../utils/showState';
import { logger } from '../utils/logger';

/**
 * Alerts in the studio: read the line, fire a test alert, pause, resume,
 * skip or clear. Running them is for the host and producers, like the Show
 * panel; anyone in the session may read the line. The spoken clip is served
 * by its random id to the stream renderer, which has no account.
 */

const callerId = (req: Request): string | undefined => (req.user?.userId ? String(req.user.userId) : undefined);
const CONTROLS = ['pause', 'resume', 'skip', 'clear'] as const;
type Control = (typeof CONTROLS)[number];

type Access = NonNullable<Awaited<ReturnType<typeof findSessionRole>>>;

/** The session when the caller may run alerts; otherwise the answer is already sent. */
async function runner(req: Request, res: Response): Promise<Access | null> {
  const access = await findSessionRole(String(req.params.id), callerId(req));
  if (!access) {
    res.status(404).json({ success: false, message: 'Session not found' });
    return null;
  }
  if (!canRunShow(access.role)) {
    res.status(403).json({ success: false, message: 'Only the host or a producer can run alerts' });
    return null;
  }
  return access;
}

export const getAlerts = async (req: Request, res: Response): Promise<void> => {
  try {
    const access = await findSessionRole(String(req.params.id), callerId(req));
    if (!access || !canReadShow(access.role)) {
      res.status(404).json({ success: false, message: 'Session not found' });
      return;
    }
    const sessionId = String(access.session._id);
    // The platform sources' states ride along for the Alerts card (pushed later as socket alerts:sources).
    res.json({ success: true, data: { ...alertQueue().snapshot(sessionId), sources: alertSourceRunner().statusOf(sessionId) } });
  } catch (error) {
    logger.error('GET /api/sessions/:id/alerts failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not read the alerts' });
  }
};

export const postTestAlert = async (req: Request, res: Response): Promise<void> => {
  try {
    const access = await runner(req, res);
    if (!access) return;
    const parsed = parseTestAlert(req.body, crypto.randomBytes(8).toString('hex'), Date.now());
    if (!parsed.ok) {
      res.status(400).json({ success: false, message: parsed.message });
      return;
    }
    const sessionId = String(access.session._id);
    const queued = alertQueue().enqueue(sessionId, parsed.event);
    if (!queued.ok) {
      res.status(429).json({ success: false, message: 'The alert line is full. Skip or clear some first.' });
      return;
    }
    res.status(202).json({ success: true, data: alertQueue().snapshot(sessionId) });
  } catch (error) {
    logger.error('POST /api/sessions/:id/alerts/test failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not send the test alert' });
  }
};

export const postAlertControl = async (req: Request, res: Response): Promise<void> => {
  try {
    const access = await runner(req, res);
    if (!access) return;
    const action = (req.body as { action?: unknown } | undefined)?.action;
    if (!CONTROLS.includes(action as Control)) {
      res.status(400).json({ success: false, message: `Action must be one of ${CONTROLS.join(', ')}` });
      return;
    }
    const sessionId = String(access.session._id);
    const q = alertQueue();
    if (action === 'pause' || action === 'resume') q.setPaused(sessionId, action === 'pause');
    else if (action === 'skip') q.skip(sessionId);
    else q.clear(sessionId);
    res.json({ success: true, data: q.snapshot(sessionId) });
  } catch (error) {
    logger.error('POST /api/sessions/:id/alerts/control failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not change the alerts' });
  }
};

export const getAlertSpeech = (req: Request, res: Response): void => {
  const clip = speechClip(String(req.params.id), String(req.params.clipId));
  if (!clip) {
    res.status(404).json({ success: false, message: 'Not found' });
    return;
  }
  res.setHeader('Content-Type', clip.type);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(clip.audio);
};
