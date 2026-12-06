import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Setup, { type ISetup } from '../models/Setup';
import { findSessionRole } from '../services/sessionAccess';
import { canOnDoc } from '../services/workspaceAccess';
import { applyLook, type LookOutcome } from '../services/packLook';
import { canRunShow } from '../utils/showState';
import { sessionPacks } from '../services/packs/sessionPacks';
import { setupWorkspaceId } from '../services/setupDestinations';
import { listedWithAccounts } from './setupController';
import { clearOverlay } from '../services/sceneOverlayStore';
import { getIOSafe } from '../services/socketService';
import { broadcastStage } from '../services/stageState';
import { logger } from '../utils/logger';

/**
 * A setup's look (docs/THEME_PACKS.md section 4): `PUT /api/setups/:id/look`
 * from the Setups Look tab (people who may edit the setup), and
 * `POST /api/sessions/:id/look` from the studio Show panel (the host or a
 * producer; the session's own setup, straight to air). Body: what the
 * creator chose, `{mode: change|update|tune, packId, version?, palette?,
 * colors?, fonts?, fields?, logo?, confirm?, scenesRev?}`; the server builds
 * the scenes and brand itself (services/packLook.ts).
 */

async function answer(res: Response, out: LookOutcome): Promise<void> {
  if (!out.ok) {
    res.status(out.status).json({ success: false, message: out.message, ...(out.needsConfirm ? { needsConfirm: true } : {}), ...(out.setup ? { setup: await listedWithAccounts(out.setup) } : {}) });
    return;
  }
  res.json({ success: true, setup: await listedWithAccounts(out.setup), brand: out.brand, switched: out.switched, summary: out.summary });
}

export const putSetupLook = async (req: Request, res: Response): Promise<void> => {
  try {
    const setup = mongoose.Types.ObjectId.isValid(req.params.id) ? await Setup.findById(req.params.id) : null;
    if (!setup || !(await canOnDoc(String(req.user?.userId), setup, 'edit'))) { res.status(404).json({ success: false, message: 'Setup not found' }); return; }
    await answer(res, await applyLook(setup, req.body ?? {}));
  } catch (error) {
    logger.error('PUT /api/setups/:id/look failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not change the look.' });
  }
};

/** The setup a session shows: the one picked for it, else the host's default (services/stageState.ts liveSetup). */
export async function sessionSetup(hostId: string, setupId: string | undefined): Promise<ISetup | null> {
  if (setupId && mongoose.Types.ObjectId.isValid(setupId)) return Setup.findOne({ _id: setupId, userId: hostId });
  return Setup.findOne({ userId: hostId, isDefault: true });
}

export const postSessionLook = async (req: Request, res: Response): Promise<void> => {
  try {
    const access = await findSessionRole(String(req.params.id), req.user?.userId ? String(req.user.userId) : undefined);
    if (!access) { res.status(404).json({ success: false, message: 'Session not found' }); return; }
    if (!canRunShow(access.role)) { res.status(403).json({ success: false, message: 'Only the host or a producer can change the look.' }); return; }
    const setup = await sessionSetup(String(access.session.userId), access.session.live?.setupId ? String(access.session.live.setupId) : undefined);
    if (!setup) { res.status(404).json({ success: false, message: 'This session has no setup to restyle.' }); return; }
    const sessionId = String(access.session._id);
    const out = await applyLook(setup, req.body ?? {}, { live: { sessionId } });
    // A new pack brings new words and colours: a producer's session-only edits of the old one go (services/sceneOverlayStore.ts).
    if (out.ok && out.switched && access.session.sceneOverlay) {
      await clearOverlay(sessionId);
      const io = getIOSafe();
      if (io) await broadcastStage(io, sessionId);
    }
    await answer(res, out);
  } catch (error) {
    logger.error('POST /api/sessions/:id/look failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not change the look.' });
  }
};

/**
 * `GET /api/sessions/:id/packs` (host or producer): the packs of the workspace
 * the session's setup lives in, for the Show panel's presets and pack chips
 * (services/packs/sessionPacks.ts). Scoped by the setup, never by the viewer.
 */
export const getSessionPacks = async (req: Request, res: Response): Promise<void> => {
  try {
    const access = await findSessionRole(String(req.params.id), req.user?.userId ? String(req.user.userId) : undefined);
    if (!access) { res.status(404).json({ success: false, message: 'Session not found' }); return; }
    if (!canRunShow(access.role)) { res.status(403).json({ success: false, message: 'Only the host or a producer can see the show packs.' }); return; }
    const setup = await sessionSetup(String(access.session.userId), access.session.live?.setupId ? String(access.session.live.setupId) : undefined);
    if (!setup) { res.json({ success: true, packs: [] }); return; }
    res.json({ success: true, packs: await sessionPacks(await setupWorkspaceId(setup), setup.scenes) });
  } catch (error) {
    logger.error('GET /api/sessions/:id/packs failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not read the show packs.' });
  }
};
