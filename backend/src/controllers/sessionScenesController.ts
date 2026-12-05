import { Request, Response } from 'express';
import type { ISetup } from '../models/Setup';
import { findSessionRole } from '../services/sessionAccess';
import { applyScenes } from '../services/setupScenes';
import { refreshOverlay } from '../services/overlayLink';
import { canOnDoc } from '../services/workspaceAccess';
import { getIOSafe } from '../services/socketService';
import { broadcastStage } from '../services/stageState';
import { canRunShow } from '../utils/showState';
import { defaultScenes } from '../utils/sceneSchema';
import { PRODUCER_LIMIT_MESSAGE, producerScenesAllowed } from '../utils/producerSceneRules';
import { logger } from '../utils/logger';
import { refreshLiveSessions } from './setupController';
import { sessionSetup } from './packLookController';

/**
 * The studio's in-place scene editor (OBS Studio Mode: edit without leaving
 * the show). `GET|PUT /api/sessions/:id/scenes` read and save the scenes of
 * the setup the session shows, for the host or a producer (canRunShow, the
 * Look card's rule). Only scenes travel here, never destinations or keys.
 * The on-air scene stays pinned until Send to air (services/stageState.ts).
 *
 * Writes (security review 2026-12-04): only while the session is waiting or
 * running. Someone who may edit the setup itself (its owner, or an editor of
 * its workspace) writes in full and every session showing the setup follows,
 * as from the Setups editor. Anyone else (a producer from another account)
 * may only arrange and reword what is already there (utils/producerSceneRules.ts,
 * judged against the saved scenes), and only this session is refreshed.
 */

const scenesView = (s: ISetup, full: boolean) => ({
  id: String(s._id), name: s.name,
  scenes: Array.isArray(s.scenes) && s.scenes.length ? s.scenes : defaultScenes(),
  scenesRev: s.scenesRev ?? 0,
  /** False: arrange and reword only (the editor says so). */
  full,
});

type Found = { setup: ISetup; sessionId: string; status: string; full: boolean } | { status: number; message: string };

async function crewSetup(req: Request): Promise<Found> {
  const userId = req.user?.userId ? String(req.user.userId) : undefined;
  const access = await findSessionRole(String(req.params.id), userId);
  if (!access) return { status: 404, message: 'Session not found' };
  if (!canRunShow(access.role)) return { status: 403, message: 'Only the host or a producer can edit the scenes.' };
  const setup = await sessionSetup(String(access.session.userId), access.session.live?.setupId ? String(access.session.live.setupId) : undefined);
  if (!setup) return { status: 404, message: 'This session has no setup to edit.' };
  const full = Boolean(userId) && await canOnDoc(userId!, setup, 'edit');
  return { setup, sessionId: String(access.session._id), status: String(access.session.status), full };
}

export const getSessionScenes = async (req: Request, res: Response): Promise<void> => {
  try {
    const found = await crewSetup(req);
    if (!('setup' in found)) { res.status(found.status).json({ success: false, message: found.message }); return; }
    res.json({ success: true, setup: scenesView(found.setup, found.full) });
  } catch (error) {
    logger.error('GET /api/sessions/:id/scenes failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not open the scenes.' });
  }
};

export const putSessionScenes = async (req: Request, res: Response): Promise<void> => {
  try {
    const found = await crewSetup(req);
    if (!('setup' in found)) { res.status(found.status).json({ success: false, message: found.message }); return; }
    const { setup, full, sessionId } = found;
    if (found.status !== 'waiting' && found.status !== 'active') { res.status(403).json({ success: false, message: 'This session is not running, so its scenes cannot be changed from here. Edit the setup in Setups.' }); return; }
    const limit = full ? undefined : (saved: Parameters<typeof producerScenesAllowed>[0], next: Parameters<typeof producerScenesAllowed>[1]) => (producerScenesAllowed(saved, next) ? null : PRODUCER_LIMIT_MESSAGE);
    const wrote = await applyScenes(setup, req.body ?? {}, limit);
    if (!wrote.ok) { res.status(wrote.status).json({ success: false, message: wrote.message, ...(wrote.status === 409 ? { setup: scenesView(setup, full) } : {}) }); return; }
    await setup.save();
    if (full) {
      await refreshLiveSessions(String(setup._id), String(setup.userId), setup.isDefault);
      if (setup.overlayHash) await refreshOverlay(String(setup._id));
    } else {
      const io = getIOSafe();
      if (io) await broadcastStage(io, sessionId);
    }
    res.json({ success: true, setup: scenesView(setup, full) });
  } catch (error) {
    logger.error('PUT /api/sessions/:id/scenes failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not save the scenes.' });
  }
};
