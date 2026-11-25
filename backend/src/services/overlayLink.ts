import Setup, { type ISetup } from '../models/Setup';
import Session from '../models/Session';
import Brand from '../models/Brand';
import { logger } from '../utils/logger';
import { open, seal } from '../utils/secretBox';
import { withNested } from '../utils/sceneSchema';
import { DEFAULT_BRAND, sanitizeBrand } from '../utils/brandSchema';
import { graphicsOnly } from '../utils/overlayLayers';
import { hashOverlayToken, isOverlayTokenShape, newOverlayToken, overlayRoom } from '../utils/overlayToken';
import { emitOverlayState, overlayFromStage, type OverlayState } from './overlayFeed';
import { readStageState } from './stageState';
import { getIOSafe } from './socketService';

/**
 * Overlay links (tracker show-overlay-link): a setup's graphics as a secret,
 * read-only browser-source URL for OBS / Streamlabs Desktop. One link per
 * setup; making a new one revokes the old one, and turning it off revokes it.
 * Pages holding a revoked secret are disconnected at once and get 404 after.
 */

/** Drop every overlay page still on an old secret (they then ask the server and get 404). */
function dropPages(hash: string | undefined): void {
  if (!hash) return;
  getIOSafe()?.in(overlayRoom(hash)).disconnectSockets(true);
}

/** A new secret for the setup (the old one, if any, stops working). Returns the secret to show its owner. */
export async function createOverlayLink(setup: ISetup): Promise<string> {
  const old = setup.overlayHash;
  const token = newOverlayToken();
  setup.overlayHash = hashOverlayToken(token);
  setup.overlayCipher = seal(token);
  setup.overlayAt = new Date();
  await setup.save();
  dropPages(old);
  logger.info('Overlay link made', { setupId: String(setup._id), replaced: Boolean(old) });
  return token;
}

export async function revokeOverlayLink(setup: ISetup): Promise<void> {
  const old = setup.overlayHash;
  if (!old) return;
  setup.set('overlayHash', undefined);
  setup.set('overlayCipher', undefined);
  setup.set('overlayAt', undefined);
  await setup.save();
  dropPages(old);
  logger.info('Overlay link turned off', { setupId: String(setup._id) });
}

/** The owner's view: the current secret (to copy again) or none. */
export function overlayLinkOf(setup: ISetup): { token: string; createdAt: Date | null } | null {
  if (!setup.overlayHash || !setup.overlayCipher) return null;
  try { return { token: open(setup.overlayCipher), createdAt: setup.overlayAt ?? null }; } catch { return null; }
}

/** The setup an overlay secret belongs to; null for anything else (bad shape, revoked, never made). */
export async function setupByOverlayToken(token: unknown): Promise<ISetup | null> {
  if (!isOverlayTokenShape(token)) return null;
  return Setup.findOne({ overlayHash: hashOverlayToken(token) }).select('userId isDefault scenes brandId overlayHash');
}

/** No session shows the setup: its first scene's graphics, with no show running. */
async function idleOverlay(setup: ISetup): Promise<OverlayState> {
  const scenes = Array.isArray(setup.scenes) ? setup.scenes : [];
  const first = scenes[0] ? graphicsOnly(withNested(scenes[0], scenes)) : null;
  const brandDoc = setup.brandId ? await Brand.findById(setup.brandId).lean() : null;
  return { scene: first, brand: brandDoc ? sanitizeBrand(brandDoc) : DEFAULT_BRAND, show: null, serverNow: Date.now(), live: false };
}

/** What an overlay page draws right now: the live session using this setup, else the setup at rest. */
export async function currentOverlay(setup: ISetup): Promise<OverlayState> {
  const id = String(setup._id);
  const sessions = await Session.find({
    userId: setup.userId,
    status: { $in: ['active', 'waiting'] },
    $or: [{ 'live.setupId': setup._id }, ...(setup.isDefault ? [{ 'live.setupId': { $exists: false } }] : [])],
  }).sort({ updatedAt: -1 }).select('_id').limit(5).lean();
  for (const s of sessions) {
    const state = await readStageState(String(s._id));
    if (state?.scene && state.scene.setupId === id) return overlayFromStage(state);
  }
  return idleOverlay(setup);
}

/** The setup's scenes or brand changed while no session shows it: its overlay pages redraw. */
export async function refreshOverlay(setupId: string): Promise<void> {
  try {
    const setup = await Setup.findById(setupId).select('userId isDefault scenes brandId overlayHash');
    const io = getIOSafe();
    if (!setup?.overlayHash || !io) return;
    emitOverlayState(io, setup.overlayHash, await currentOverlay(setup));
  } catch (error) {
    logger.warn('Overlay not refreshed', { setupId, error: (error as Error).message });
  }
}
