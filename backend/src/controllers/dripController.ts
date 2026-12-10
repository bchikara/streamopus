import { Request, Response } from 'express';
import { cancelDrip, createDrip, editDrip, listDrips, planForDrip } from '../services/social/drip';
import { PostError } from '../services/social/posts';
import { logger } from '../utils/logger';

/**
 * REST for drips (tracker social-crosspost-drip), under /api/social/drips:
 * POST /plan (nothing posted), POST / (schedule the reviewed plan), GET /,
 * PATCH /:id (times and captions of waiting posts), DELETE /:id (cancel).
 */

function fail(res: Response, error: unknown, what: string): void {
  if (error instanceof PostError) { res.status(error.status).json({ success: false, code: error.code || undefined, message: error.message }); return; }
  logger.error(what, error as Error);
  res.status(500).json({ success: false, message: 'Something went wrong. Try again.' });
}

const uid = (req: Request): string => String(req.user?.userId);

export async function postDripPlan(req: Request, res: Response): Promise<void> {
  try { res.json({ success: true, plan: await planForDrip(uid(req), req.body) }); } catch (e) { fail(res, e, 'Drip plan failed'); }
}

export async function postDrip(req: Request, res: Response): Promise<void> {
  try { res.status(201).json({ success: true, drip: await createDrip(uid(req), req.body) }); } catch (e) { fail(res, e, 'Drip create failed'); }
}

export async function getDrips(req: Request, res: Response): Promise<void> {
  try { res.json({ success: true, drips: await listDrips(uid(req)) }); } catch (e) { fail(res, e, 'Drip list failed'); }
}

export async function patchDrip(req: Request, res: Response): Promise<void> {
  try { res.json({ success: true, drip: await editDrip(uid(req), req.params.id, req.body) }); } catch (e) { fail(res, e, 'Drip edit failed'); }
}

export async function deleteDrip(req: Request, res: Response): Promise<void> {
  try { res.json({ success: true, ...(await cancelDrip(uid(req), req.params.id)) }); } catch (e) { fail(res, e, 'Drip cancel failed'); }
}
