import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import Project from '../models/Project';
import { env } from '../config/env';
import { canUploadTo } from '../services/sessionAccess';
import { createPhoneLink, phoneLinkStatus, revokePhoneLink } from '../services/phoneUpload';
import { logger } from '../utils/logger';

/**
 * "From your phone" links (services/phoneUpload.ts). The owner makes one for
 * a show and watches its files arrive; the phone page reads what it may do.
 * The uploads themselves go through /api/uploads/multipart.
 */

const fail = (res: Response, e: unknown, what: string): void => {
  logger.error(what, e as Error);
  res.status(500).json({ success: false, message: 'Something went wrong. Try again.' });
};

/** POST /api/phone-uploads {projectId} */
export async function createLink(req: Request, res: Response): Promise<void> {
  try {
    const userId = String(req.user?.userId);
    const projectId = (req.body as { projectId?: unknown }).projectId;
    if (typeof projectId !== 'string' || !mongoose.Types.ObjectId.isValid(projectId) || !(await canUploadTo(userId, projectId, undefined))) {
      res.status(403).json({ success: false, message: 'You cannot add files to this show.' }); return;
    }
    const link = await createPhoneLink(userId, projectId);
    const url = `${env.FRONTEND_URL.replace(/\/$/, '')}/u/${link.token}`;
    res.json({ success: true, id: link.id, url, expiresAt: link.expiresAt.toISOString() });
  } catch (e) { fail(res, e, 'Phone upload link failed'); }
}

/** GET /api/phone-uploads/:id: the link's state and its files, for the desktop dialog (polled). */
export async function linkStatus(req: Request, res: Response): Promise<void> {
  try {
    const status = await phoneLinkStatus(String(req.user?.userId), String(req.params.id));
    if (!status) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    res.json({ success: true, state: status.state, expiresAt: status.expiresAt.toISOString(), files: status.files });
  } catch (e) { fail(res, e, 'Phone upload status failed'); }
}

/** DELETE /api/phone-uploads/:id: the link stops working at once. */
export async function revokeLink(req: Request, res: Response): Promise<void> {
  try {
    if (!(await revokePhoneLink(String(req.user?.userId), String(req.params.id)))) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    res.json({ success: true });
  } catch (e) { fail(res, e, 'Phone upload revoke failed'); }
}

/** GET /api/phone-uploads/phone/me (X-Upload-Token): what the phone page shows. Only the show's name, nothing about the account. */
export async function phoneInfo(req: Request, res: Response): Promise<void> {
  try {
    const grant = req.phoneUpload;
    if (!grant) { res.status(401).json({ success: false }); return; }
    const show = await Project.findById(grant.projectId).select('name').lean<{ name?: string } | null>();
    res.json({ success: true, projectId: grant.projectId, showName: show?.name ?? 'your show', maxGb: env.UPLOAD_MAX_GB });
  } catch (e) { fail(res, e, 'Phone upload info failed'); }
}
