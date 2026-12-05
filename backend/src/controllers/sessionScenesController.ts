import { Request, Response } from 'express';
import type { ISetup } from '../models/Setup';
import { findSessionRole } from '../services/sessionAccess';
import { applyScenes } from '../services/setupScenes';
import { refreshOverlay } from '../services/overlayLink';
import { canRunShow } from '../utils/showState';
import { defaultScenes } from '../utils/sceneSchema';
import { logger } from '../utils/logger';
import { refreshLiveSessions } from './setupController';
import { sessionSetup } from './packLookController';

/**
 * The studio's in-place scene editor (OBS Studio Mode: edit without leaving
 * the show). `GET|PUT /api/sessions/:id/scenes` read and save the scenes of
 * the setup the session shows, for the host or a producer: the same rule as
 * the Look card (`POST /api/sessions/:id/look`, canRunShow). Only scenes
 * travel here, never destinations or keys. The on-air scene stays pinned
 * until Send to air (services/stageState.ts onAirVersion).
 */

const scenesView = (s: ISetup) => ({
  id: String(s._id), name: s.name,
  scenes: Array.isArray(s.scenes) && s.scenes.length ? s.scenes : defaultScenes(),
  scenesRev: s.scenesRev ?? 0,
});

type Found = { setup: ISetup } | { status: number; message: string };

async function crewSetup(req: Request): Promise<Found> {
  const access = await findSessionRole(String(req.params.id), req.user?.userId ? String(req.user.userId) : undefined);
  if (!access) return { status: 404, message: 'Session not found' };
  if (!canRunShow(access.role)) return { status: 403, message: 'Only the host or a producer can edit the scenes.' };
  const setup = await sessionSetup(String(access.session.userId), access.session.live?.setupId ? String(access.session.live.setupId) : undefined);
  return setup ? { setup } : { status: 404, message: 'This session has no setup to edit.' };
}

export const getSessionScenes = async (req: Request, res: Response): Promise<void> => {
  try {
    const found = await crewSetup(req);
    if (!('setup' in found)) { res.status(found.status).json({ success: false, message: found.message }); return; }
    res.json({ success: true, setup: scenesView(found.setup) });
  } catch (error) {
    logger.error('GET /api/sessions/:id/scenes failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not open the scenes.' });
  }
};

export const putSessionScenes = async (req: Request, res: Response): Promise<void> => {
  try {
    const found = await crewSetup(req);
    if (!('setup' in found)) { res.status(found.status).json({ success: false, message: found.message }); return; }
    const { setup } = found;
    const wrote = await applyScenes(setup, req.body ?? {});
    if (!wrote.ok) { res.status(wrote.status).json({ success: false, message: wrote.message, ...(wrote.status === 409 ? { setup: scenesView(setup) } : {}) }); return; }
    await setup.save();
    await refreshLiveSessions(String(setup._id), String(setup.userId), setup.isDefault);
    if (setup.overlayHash) await refreshOverlay(String(setup._id));
    res.json({ success: true, setup: scenesView(setup) });
  } catch (error) {
    logger.error('PUT /api/sessions/:id/scenes failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not save the scenes.' });
  }
};
