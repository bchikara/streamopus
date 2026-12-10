import { Request, Response } from 'express';
import { listingsFor, ListingError, removeListing, saveListing, saveThumbnail } from '../services/social/scheduledStreams';
import { logger } from '../utils/logger';

/**
 * REST for a session's stream listings (tracker stream-titles-schedule):
 * GET /api/sessions/:id/stream-listings, PUT|DELETE .../:destinationId,
 * PUT .../:destinationId/thumbnail (raw JPEG/PNG). Host only.
 */

function fail(res: Response, error: unknown, what: string): void {
  if (error instanceof ListingError) { res.status(error.status).json({ success: false, message: error.message }); return; }
  logger.error(what, error as Error);
  res.status(500).json({ success: false, message: 'Something went wrong. Try again.' });
}

const uid = (req: Request): string => String(req.user?.userId);

export async function getListings(req: Request, res: Response): Promise<void> {
  try { res.json({ success: true, ...(await listingsFor(uid(req), req.params.id)) }); } catch (e) { fail(res, e, 'Stream listings read failed'); }
}

export async function putListing(req: Request, res: Response): Promise<void> {
  try { res.json({ success: true, listing: await saveListing(uid(req), req.params.id, req.params.destinationId, req.body) }); } catch (e) { fail(res, e, 'Stream listing save failed'); }
}

export async function putListingThumbnail(req: Request, res: Response): Promise<void> {
  try { res.json({ success: true, listing: await saveThumbnail(uid(req), req.params.id, req.params.destinationId, req.body) }); } catch (e) { fail(res, e, 'Stream listing thumbnail failed'); }
}

export async function deleteListing(req: Request, res: Response): Promise<void> {
  try { res.json({ success: true, listing: await removeListing(uid(req), req.params.id, req.params.destinationId) }); } catch (e) { fail(res, e, 'Stream listing remove failed'); }
}
