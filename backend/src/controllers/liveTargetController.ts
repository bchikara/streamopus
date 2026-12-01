import type { Request, Response } from 'express';
import { logger } from '../utils/logger';
import { findSessionRole } from '../services/sessionAccess';
import { registerPasted } from '../services/liveTargets';

/**
 * POST /api/livekit/destinations {roomName, platform, url, streamKey}: a key
 * typed into the Go live dialog for this show only. The server seals it and
 * answers with a handle (services/liveTargets.ts), a masked hint and the
 * ingest host; the browser goes live and switches it on or off by the
 * handle and never reads the address or key back. Host only: producers go
 * live with the host's saved setups (utils/producerControl.ts).
 */
export const registerDestination = async (req: Request, res: Response): Promise<void> => {
  try {
    const body = (req.body ?? {}) as { roomName?: unknown };
    const userId = String(req.user?.userId);
    const access = await findSessionRole(String(body.roomName ?? ''), userId);
    if (!access || access.role !== 'host') { res.status(403).json({ error: 'Only the host can add a destination here.' }); return; }
    if (access.session.kind === 'meeting') { res.status(409).json({ error: 'A meeting is not streamed or recorded' }); return; }
    const r = await registerPasted(String(access.session._id), userId, req.body);
    if (typeof r === 'string') { res.status(400).json({ error: r }); return; }
    res.status(201).json({ destination: r });
  } catch (error) {
    logger.error('Adding a stream destination failed', error as Error);
    res.status(500).json({ error: 'Could not add that destination. Try again.' });
  }
};
