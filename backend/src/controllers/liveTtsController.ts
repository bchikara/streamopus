import type { NextFunction, Request, Response } from 'express';
import { logger } from '../utils/logger';
import { readTtsLine } from '../utils/liveAudio';
import { findSessionRole } from '../services/sessionAccess';
import { speakLine } from '../services/liveTts';

/**
 * POST /api/live-tts/:sessionId {text, voiceId} -> the line read aloud (audio/mpeg or audio/wav).
 * Host or producer of a session that has not ended (403 otherwise; guests never). Validation, blocked
 * words, stock voices only and the activity log: utils/liveAudio.ts, services/liveTts.ts.
 * `runsThisSession` runs before the limiters, so someone outside the session cannot use up its quota.
 */

interface Located { sessionName: string; where: { projectId: unknown } | { doc: { userId: unknown } } }

export async function runsThisSession(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const found = await findSessionRole(String(req.params.sessionId ?? ''), req.user?.userId ? String(req.user.userId) : undefined);
    if (!found || (found.role !== 'host' && found.role !== 'producer')) {
      res.status(403).json({ success: false, code: 'not-crew', message: 'Only the host or a producer can speak lines on stream.' });
      return;
    }
    if (found.session.status === 'ended') {
      res.status(409).json({ success: false, code: 'ended', message: 'This session has ended.' });
      return;
    }
    const s = found.session;
    const located: Located = { sessionName: s.name || 'Session', where: s.projectId ? { projectId: s.projectId } : { doc: { userId: s.userId } } };
    res.locals.liveTts = located;
    next();
  } catch (error) {
    logger.error('live TTS access check failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'That could not be checked. Try again.' });
  }
}

export async function speakOnStream(req: Request, res: Response): Promise<void> {
  try {
    const line = readTtsLine(req.body);
    if (!line.ok) { res.status(400).json({ success: false, code: line.code, message: line.message }); return; }
    const located = res.locals.liveTts as Located;
    const out = await speakLine({ sessionId: String(req.params.sessionId), sessionName: located.sessionName, where: located.where, userId: String(req.user?.userId), text: line.text, voiceId: line.voiceId });
    if (!out.ok) { res.status(out.status).json({ success: false, code: out.code, message: out.message }); return; }
    res.setHeader('Content-Type', out.contentType);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Voice-Name', encodeURIComponent(out.voiceName));
    res.status(200).send(out.audio);
  } catch (error) {
    logger.error('live TTS failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'The line could not be read. Try again.' });
  }
}
