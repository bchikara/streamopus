import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { TokenVerifier } from 'livekit-server-sdk';
import { env } from '../config/env';
import { findSessionRole } from '../services/sessionAccess';
import { boardPages, loadBoard, snapshotOf } from '../services/whiteboardStore';
import { logger } from '../utils/logger';

/**
 * GET /api/sessions/:id/whiteboard: the session's whiteboard pages for the
 * Library (view only; the browser draws them and makes the PNG and PDF).
 * Anyone in the session may read it, like the session itself.
 */
export const getWhiteboard = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = req.user?.userId ? String(req.user.userId) : undefined;
    const access = await findSessionRole(String(req.params.id), userId);
    if (!access) {
      res.status(404).json({ success: false, message: 'Session not found' });
      return;
    }
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({ success: true, pages: await boardPages(String(access.session._id)) });
  } catch (error) {
    logger.error('GET /api/sessions/:id/whiteboard failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not load the whiteboard' });
  }
};

/** The LiveKit token in `Authorization: Bearer`, valid for this session's video room. */
async function roomTokenOk(req: Request, sessionId: string): Promise<boolean> {
  const header = req.headers.authorization ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return false;
  try {
    const claims = await new TokenVerifier(env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET).verify(token);
    return claims.video?.room === sessionId && claims.video?.roomJoin === true;
  } catch {
    return false;
  }
}

/**
 * GET /api/sessions/:id/whiteboard/feed: the live board and its seq for the
 * stream renderer, which has no Cue account; it proves itself with the
 * LiveKit token egress opened it with (that session's room). It then follows
 * the board from LiveKit data (services/whiteboardStore.ts).
 */
export const getWhiteboardFeed = async (req: Request, res: Response): Promise<void> => {
  try {
    const sessionId = String(req.params.id);
    if (!mongoose.Types.ObjectId.isValid(sessionId) || !(await roomTokenOk(req, sessionId))) {
      res.status(404).json({ success: false, message: 'Not found' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, ...snapshotOf(await loadBoard(sessionId)) });
  } catch (error) {
    logger.error('GET /api/sessions/:id/whiteboard/feed failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not load the whiteboard' });
  }
};
