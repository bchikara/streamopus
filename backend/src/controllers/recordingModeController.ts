import { Request, Response } from 'express';
import Session from '../models/Session';
import { findSessionRole } from '../services/sessionAccess';
import { getIOSafe } from '../services/socketService';
import { logger } from '../utils/logger';
import { policyForSession } from '../services/recordingPolicy';
import { mayControlRecording } from '../utils/recordingPolicy';

/**
 * The "Audio only" switch (services/recordingMode.ts). Saved on the session;
 * the host and producers can change it, everyone in the session can read it
 * (guests are told their camera is not recorded). It cannot change while a
 * take is running: a take is one mode from start to stop.
 */

const callerId = (req: Request): string | undefined => (req.user?.userId ? String(req.user.userId) : undefined);

export const getRecordingMode = async (req: Request, res: Response): Promise<void> => {
  try {
    const access = await findSessionRole(String(req.params.id), callerId(req));
    if (!access) {
      res.status(404).json({ success: false, message: 'Session not found' });
      return;
    }
    // The webinar's host-only policy (utils/recordingPolicy.ts), so a producer's Record is off in advance.
    const policy = await policyForSession(String(access.session._id));
    res.json({ success: true, audioOnly: Boolean(access.session.audioOnly), mayRecord: mayControlRecording(access.role, policy), hostOnly: policy.hostOnly });
  } catch (error) {
    logger.error('GET /api/sessions/:id/recording-mode failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not read the setting' });
  }
};

export const putRecordingMode = async (req: Request, res: Response): Promise<void> => {
  try {
    const on = (req.body as { audioOnly?: unknown })?.audioOnly;
    if (typeof on !== 'boolean') {
      res.status(400).json({ success: false, message: 'audioOnly must be true or false' });
      return;
    }
    const access = await findSessionRole(String(req.params.id), callerId(req));
    if (access?.role !== 'host' && access?.role !== 'producer') {
      res.status(403).json({ success: false, message: 'Only the host or a producer can change this' });
      return;
    }
    // Checked in the same write, so a take that starts at this moment wins. The write matches only a session
    // in the other mode: modifiedCount cannot tell, since timestamps adds updatedAt to every $set.
    const free = { _id: access.session._id, recordingActive: { $ne: true } };
    // A session without the field is off.
    const isOn = { audioOnly: true };
    const isOff = { audioOnly: { $ne: true } };
    const flipped = await Session.updateOne({ ...free, ...(on ? isOff : isOn) }, { $set: { audioOnly: on } });
    if (flipped.matchedCount === 0 && !(await Session.exists({ ...free, ...(on ? isOn : isOff) }))) {
      res.status(409).json({ success: false, message: 'Stop the take first. A take stays in one mode from start to stop.' });
      return;
    }
    const sessionId = String(access.session._id);
    // `changed`: false when it already was in this mode, so nobody is told about a change that did not happen.
    getIOSafe()?.to(`studio:${sessionId}`).emit('recording-mode', { sessionId, audioOnly: on, changed: flipped.matchedCount > 0 });
    res.json({ success: true, audioOnly: on });
  } catch (error) {
    logger.error('PUT /api/sessions/:id/recording-mode failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not save the setting' });
  }
};
