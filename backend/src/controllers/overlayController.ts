import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Setup, { type ISetup } from '../models/Setup';
import { logger } from '../utils/logger';
import { holdOf } from '../services/trust/holds';
import { createOverlayLink, currentOverlay, overlayLinkOf, revokeOverlayLink, setupByOverlayToken } from '../services/overlayLink';

/**
 * Overlay links: the owner makes, copies, regenerates and turns off a setup's
 * link (/api/setups/:id/overlay); an overlay page reads the graphics with the
 * secret alone (/api/overlay/:token), no account, read-only and rate-limited.
 */

async function owned(req: Request): Promise<ISetup | null> {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) return null;
  return Setup.findOne({ _id: req.params.id, userId: req.user?.userId });
}

const notFound = (res: Response) => res.status(404).json({ success: false, message: 'Setup not found' });
const linkBody = (token: string, createdAt: Date | null) => ({ on: true, token, path: `/overlay/${token}`, createdAt });

export const getOverlayLink = async (req: Request, res: Response): Promise<void> => {
  const setup = await owned(req);
  if (!setup) { notFound(res); return; }
  const link = overlayLinkOf(setup);
  res.json({ success: true, overlay: link ? linkBody(link.token, link.createdAt) : { on: false } });
};

/** Turn on, or regenerate: a new secret every time, so the old link stops working. */
export const createOverlay = async (req: Request, res: Response): Promise<void> => {
  try {
    const setup = await owned(req);
    if (!setup) { notFound(res); return; }
    const token = await createOverlayLink(setup);
    res.status(201).json({ success: true, overlay: linkBody(token, setup.overlayAt ?? null) });
  } catch (error) {
    logger.error('Overlay link not made', error as Error);
    res.status(500).json({ success: false, message: 'Could not make the overlay link' });
  }
};

export const deleteOverlay = async (req: Request, res: Response): Promise<void> => {
  const setup = await owned(req);
  if (!setup) { notFound(res); return; }
  await revokeOverlayLink(setup);
  res.json({ success: true, overlay: { on: false } });
};

/** Public: what the overlay page draws now. Same 404 for a bad, revoked or unknown secret. */
export const readOverlay = async (req: Request, res: Response): Promise<void> => {
  try {
    const setup = await setupByOverlayToken(req.params.token);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (!setup) { res.status(404).json({ success: false, message: 'This overlay link is off or was replaced.' }); return; }
    // The setup's owner suspended: the overlay draws nothing (services/trust/holds.ts).
    const hold = await holdOf({ ownerId: setup.userId });
    if (hold) { res.status(hold.status).json({ success: false, code: 'removed', message: hold.message }); return; }
    res.json({ success: true, overlay: await currentOverlay(setup) });
  } catch (error) {
    logger.error('Overlay read failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load the overlay' });
  }
};
