import { Request, Response } from 'express';
import type { ISetup } from '../models/Setup';
import { findSessionRole } from '../services/sessionAccess';
import { applyScenes } from '../services/setupScenes';
import { versionAfterChange } from '../services/docVersions';
import { setupRef, setupSnapshot } from '../services/docSnapshots';
import { refreshOverlay } from '../services/overlayLink';
import { canOnDoc } from '../services/workspaceAccess';
import { getIOSafe } from '../services/socketService';
import { broadcastStage } from '../services/stageState';
import { clearOverlay, overlayOf, sessionScenes, sessionScenesRev, writeOverlay } from '../services/sceneOverlayStore';
import { canRunShow, visibilityChanges } from '../utils/showState';
import { dropLayerSwitches } from '../services/showControl';
import { defaultScenes, sanitizeScenes, type Scene } from '../utils/sceneSchema';
import { combinedRev } from '../utils/sceneOverlay';
import { PRODUCER_LIMIT_MESSAGE, producerScenesAllowed } from '../utils/producerSceneRules';
import { logger } from '../utils/logger';
import { refreshLiveSessions } from './setupController';
import { sessionSetup } from './packLookController';

/**
 * The studio's in-place scene editor (OBS Studio Mode: edit without leaving
 * the show). `GET|PUT /api/sessions/:id/scenes` read and save the scenes of
 * the setup the session shows, for the host or a producer (canRunShow, the
 * Look card's rule). Only scenes travel here, never destinations or keys.
 * A save shows on stage at once, on air too (services/stageState.ts onAirVersion),
 * and wins over the Show panel's on/off switch for any layer it shows or hides.
 *
 * Writes (security review 2026-12-04): only while the session is waiting or
 * running. Someone who may edit the setup itself (its owner, or an editor of
 * its workspace) writes in full and every session showing the setup follows,
 * as from the Setups editor. Anyone else (a producer from another account)
 * may only arrange and reword what is already there (utils/producerSceneRules.ts,
 * judged against the saved scenes); that edit is kept on this session only
 * (utils/sceneOverlay.ts), never written into the host's setup, so the next
 * session starts from the setup as the host saved it (studio leftovers #3).
 */

type Access = NonNullable<Awaited<ReturnType<typeof findSessionRole>>>;
type Ok = { setup: ISetup; session: Access['session']; full: boolean };
type Found = Ok | { status: number; message: string };

const savedScenes = (setup: ISetup): Scene[] => (Array.isArray(setup.scenes) && setup.scenes.length ? (setup.scenes as Scene[]) : defaultScenes());

/** The scenes as this session shows them (a producer's patch laid over the setup) and the revision the editor works against. */
const scenesView = (setup: ISetup, session: Access['session'], full: boolean) => {
  const id = String(setup._id);
  return {
    id, name: setup.name,
    scenes: sessionScenes(session, id, savedScenes(setup)),
    scenesRev: sessionScenesRev(session, id, setup.scenesRev ?? 0),
    /** False: arrange and reword only, for this session only (the editor says so). */
    full,
  };
};

async function crewSetup(req: Request): Promise<Found> {
  const userId = req.user?.userId ? String(req.user.userId) : undefined;
  const access = await findSessionRole(String(req.params.id), userId);
  if (!access) return { status: 404, message: 'Session not found' };
  if (!canRunShow(access.role)) return { status: 403, message: 'Only the host or a producer can edit the scenes.' };
  const setup = await sessionSetup(String(access.session.userId), access.session.live?.setupId ? String(access.session.live.setupId) : undefined);
  if (!setup) return { status: 404, message: 'This session has no setup to edit.' };
  const full = Boolean(userId) && await canOnDoc(userId!, setup, 'edit');
  return { setup, session: access.session, full };
}

export const getSessionScenes = async (req: Request, res: Response): Promise<void> => {
  try {
    const found = await crewSetup(req);
    if (!('setup' in found)) { res.status(found.status).json({ success: false, message: found.message }); return; }
    res.json({ success: true, setup: scenesView(found.setup, found.session, found.full) });
  } catch (error) {
    logger.error('GET /api/sessions/:id/scenes failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not open the scenes.' });
  }
};

const CONFLICT = 'These scenes were changed in another tab or device.';
type Body = { scenes?: unknown; scenesRev?: unknown; force?: unknown };
type Answer = { status: number; body: Record<string, unknown> };

/** Someone who may edit the setup: written to the setup (every session showing it follows); this session's patch is folded in and dropped. */
async function writeFull({ setup, session }: Ok, body: Body, by: string): Promise<Answer> {
  const expected = sessionScenesRev(session, String(setup._id), setup.scenesRev ?? 0);
  if (typeof body.scenesRev === 'number' && body.scenesRev !== expected && body.force !== true) {
    return { status: 409, body: { success: false, message: CONFLICT, setup: scenesView(setup, session, true) } };
  }
  const before = setupSnapshot(setup);
  // What the stage drew until now (a producer's patch included), to find the layers this save shows or hides.
  const shown = JSON.parse(JSON.stringify(sessionScenes(session, String(setup._id), savedScenes(setup)))) as Scene[];
  const wrote = await applyScenes(setup, { scenes: body.scenes });
  if (!wrote.ok) return { status: wrote.status, body: { success: false, message: wrote.message } };
  await setup.save();
  void versionAfterChange(setupRef(setup), before, setupSnapshot(setup), by);
  await clearOverlay(String(session._id));
  session.sceneOverlay = undefined;
  await refreshLiveSessions(String(setup._id), String(setup.userId), setup.isDefault, visibilityChanges(shown, savedScenes(setup)));
  if (setup.overlayHash) await refreshOverlay(String(setup._id));
  return { status: 200, body: { success: true, setup: scenesView(setup, session, true) } };
}

/**
 * Anyone else (a producer from another account): only arranging and
 * rewording, judged on the server against the setup as saved, and kept for
 * this session only (services/sceneOverlayStore.ts). The setup is never written.
 */
async function writeLimited({ setup, session }: Ok, body: Body, by: string | undefined): Promise<Answer> {
  const sessionId = String(session._id);
  const setupId = String(setup._id);
  const incoming = sanitizeScenes(body.scenes);
  if (typeof incoming === 'string') return { status: 400, body: { success: false, message: incoming } };
  const expected = sessionScenesRev(session, setupId, setup.scenesRev ?? 0);
  // Same rule as the Setups editor: a stated revision must be the current one (the patch is still written only over the one read here).
  if (typeof body.scenesRev === 'number' && body.scenesRev !== expected) {
    return { status: 409, body: { success: false, message: CONFLICT, setup: scenesView(setup, session, false) } };
  }
  const saved = sanitizeScenes(JSON.parse(JSON.stringify(savedScenes(setup))));
  if (typeof saved === 'string' || !producerScenesAllowed(saved, incoming)) return { status: 403, body: { success: false, message: PRODUCER_LIMIT_MESSAGE } };
  const shown = sessionScenes(session, setupId, savedScenes(setup));
  const rev = await writeOverlay(sessionId, setupId, overlayOf(session, setupId).rev, saved, incoming, by);
  if (rev === null) return { status: 409, body: { success: false, message: CONFLICT } };
  await dropLayerSwitches(sessionId, visibilityChanges(shown, incoming));
  const io = getIOSafe();
  if (io) await broadcastStage(io, sessionId);
  return { status: 200, body: { success: true, setup: { id: setupId, name: setup.name, scenes: incoming, scenesRev: combinedRev(setup.scenesRev ?? 0, rev), full: false } } };
}

export const putSessionScenes = async (req: Request, res: Response): Promise<void> => {
  try {
    const found = await crewSetup(req);
    if (!('setup' in found)) { res.status(found.status).json({ success: false, message: found.message }); return; }
    const status = String(found.session.status);
    if (status !== 'waiting' && status !== 'active') { res.status(403).json({ success: false, message: 'This session is not running, so its scenes cannot be changed from here. Edit the setup in Setups.' }); return; }
    const body = (req.body ?? {}) as Body;
    const out = found.full ? await writeFull(found, body, String(req.user?.userId)) : await writeLimited(found, body, req.user?.userId ? String(req.user.userId) : undefined);
    res.status(out.status).json(out.body);
  } catch (error) {
    logger.error('PUT /api/sessions/:id/scenes failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not save the scenes.' });
  }
};
