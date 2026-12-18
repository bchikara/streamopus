import { Request, Response } from 'express';
import Session from '../models/Session';
import { findSessionRole } from '../services/sessionAccess';
import { consentInfo, recordGuestConsent } from '../services/recordingConsent';
import { broadcastStage, endTalksOf } from '../services/stageState';
import { getIOSafe } from '../services/socketService';
import { countryFrom } from '../utils/recordingConsent';
import { logger } from '../utils/logger';

/**
 * Recording consent for one session (utils/recordingConsent.ts).
 *
 * GET  /api/sessions/:id/consent  the line to show, the host's terms link, and whether the caller agreed.
 * POST /api/sessions/:id/consent  { agree: true, via: 'join' | 'stage' } records the agreement; a guest
 *      the host asked onto the stage then goes on. { agree: false } stays backstage (the ask is dropped).
 *
 * Guests only post: the host agrees by starting a take, producers are never recorded.
 */

const callerId = (req: Request): string | undefined => (req.user?.userId ? String(req.user.userId) : undefined);

export const getConsent = async (req: Request, res: Response): Promise<void> => {
  try {
    const me = callerId(req);
    const access = await findSessionRole(String(req.params.id), me);
    if (!access || !me) {
      res.status(404).json({ success: false, message: 'Session not found' });
      return;
    }
    const info = await consentInfo(access.session, me);
    res.json({ success: true, role: access.role, ...info, agreed: access.role === 'producer' ? true : info.agreed });
  } catch (error) {
    logger.error('GET /api/sessions/:id/consent failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not read the recording notice' });
  }
};

/** Moves a guest the host asked for onto the stage, now that they agreed; or drops the ask when they declined. */
async function settleAsk(sessionId: string, userId: string, agreed: boolean): Promise<void> {
  const change = agreed
    ? await Session.updateOne({ _id: sessionId, stageAsk: userId }, { $addToSet: { stage: userId }, $pull: { stageAsk: userId } })
    // Matched only when they were asked: Session has timestamps, so modifiedCount counts updatedAt alone.
    : await Session.updateOne({ _id: sessionId, stageAsk: userId }, { $pull: { stageAsk: userId } });
  if (change.modifiedCount === 0 && !agreed) return;
  if (agreed && change.modifiedCount) await endTalksOf(sessionId, userId);
  const io = getIOSafe();
  if (io) await broadcastStage(io, sessionId);
}

export const postConsent = async (req: Request, res: Response): Promise<void> => {
  try {
    const me = callerId(req);
    const body = (req.body ?? {}) as { agree?: unknown; via?: unknown };
    if (typeof body.agree !== 'boolean') {
      res.status(400).json({ success: false, message: 'agree must be true or false' });
      return;
    }
    const access = await findSessionRole(String(req.params.id), me);
    if (!access || !me) {
      res.status(404).json({ success: false, message: 'Session not found' });
      return;
    }
    if (access.role !== 'guest') {
      res.status(400).json({ success: false, message: access.role === 'host' ? 'You agree by starting a take in your own session.' : 'Producers are never recorded.' });
      return;
    }
    const sessionId = String(access.session._id);
    if (body.agree) {
      const name = access.session.crew.find((c) => String(c.userId) === me)?.name ?? 'Guest';
      const via = body.via === 'join' ? 'join' : 'stage';
      await recordGuestConsent(access.session, me, { name, via, country: countryFrom(req.headers) });
    }
    await settleAsk(sessionId, me, body.agree);
    res.json({ success: true, agreed: body.agree });
  } catch (error) {
    logger.error('POST /api/sessions/:id/consent failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not save your answer' });
  }
};
