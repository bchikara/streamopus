import { Request, Response } from 'express';
import { findSessionRole } from '../services/sessionAccess';
import { currentClipFile, playbackLibrary, runPlayback } from '../services/playbackControl';
import { streamService } from '../services/streamService';
import { canControlPlayback, parsePlaybackRequest } from '../utils/mediaPlayback';
import { logger } from '../utils/logger';

/**
 * Playing a clip into a live show (utils/mediaPlayback.ts). Running it and
 * listing files are for the host and producers (guests cannot control
 * playback). The file route is public like scene assets: the stream renderer
 * has no Cue account, and it serves only the clip loaded right now, by its
 * random id.
 */

const callerId = (req: Request): string | undefined => (req.user?.userId ? String(req.user.userId) : undefined);

/** The caller's access when they may run playback; otherwise the refusal has been sent. */
async function crewAccess(req: Request, res: Response) {
  const access = await findSessionRole(String(req.params.id), callerId(req));
  if (!access) { res.status(404).json({ success: false, message: 'Session not found' }); return null; }
  if (!canControlPlayback(access.role)) { res.status(403).json({ success: false, message: 'Only the host or a producer can play clips into the show' }); return null; }
  return access;
}

/** POST /api/sessions/:id/playback {op, ...}: load, play, pause, seek, loop, volume, display, stop. */
export const postPlayback = async (req: Request, res: Response): Promise<void> => {
  try {
    const access = await crewAccess(req, res);
    if (!access) return;
    const parsed = parsePlaybackRequest(req.body);
    if (!parsed.ok) { res.status(400).json({ success: false, message: parsed.message }); return; }
    const out = await runPlayback(String(access.session._id), access.session.projectId, parsed.request, String(callerId(req)));
    if (!out.ok) { res.status(out.status).json({ success: false, message: out.message }); return; }
    res.json({ success: true, media: out.show.media, serverNow: out.serverNow });
  } catch (error) {
    logger.error('POST /api/sessions/:id/playback failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not change the clip' });
  }
};

/** GET /api/sessions/:id/playback/library: the host's scene videos and sounds, and files added to the show. */
export const getPlaybackLibrary = async (req: Request, res: Response): Promise<void> => {
  try {
    const access = await crewAccess(req, res);
    if (!access) return;
    res.json({ success: true, ...(await playbackLibrary(String(access.session.userId), access.session.projectId)) });
  } catch (error) {
    logger.error('GET /api/sessions/:id/playback/library failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not list the files' });
  }
};

/** GET /api/sessions/:id/playback/file/:itemId: the loaded clip's bytes, with range support. */
export const getPlaybackFile = async (req: Request, res: Response): Promise<void> => {
  try {
    const file = await currentClipFile(String(req.params.id), String(req.params.itemId));
    if (!file) { res.status(404).end(); return; }
    // The stream page loads it from the app's origin; the host's browser reads it with CORS to send its sound to the room.
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    await streamService.sendStoredFile(res, file.key, req.headers.range, file.mime);
  } catch (error) {
    logger.error('GET /api/sessions/:id/playback/file failed', { error: (error as Error).message });
    if (!res.headersSent) res.status(404).end();
  }
};
