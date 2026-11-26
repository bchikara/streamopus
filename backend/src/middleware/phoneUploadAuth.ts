import type { NextFunction, Request, Response } from 'express';
import { protect } from './authMiddleware';
import { openPhoneLink } from '../services/phoneUpload';
import { PHONE_LINK_CLOSED } from '../utils/phoneUploadToken';
import { logger } from '../utils/logger';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- global augmentation of Express.Request has no ES-module equivalent
  namespace Express {
    interface Request {
      /** Set when the request came from a "From your phone" link (services/phoneUpload.ts). */
      phoneUpload?: { id: string; projectId: string };
    }
  }
}

export const PHONE_HEADER = 'x-upload-token';

/**
 * The resumable upload routes accept either a signed-in person or a phone
 * holding an upload link (header X-Upload-Token). A phone acts as the link's
 * owner, but multipartController limits it to that one show and to uploads
 * made with the same link. With no header this is plain `protect`.
 */
export async function protectOrPhone(req: Request, res: Response, next: NextFunction): Promise<void> {
  const raw = req.headers[PHONE_HEADER];
  if (raw === undefined) { await protect(req, res, next); return; }
  try {
    const grant = await openPhoneLink(Array.isArray(raw) ? raw[0] : raw);
    if (!grant) { res.status(401).json({ success: false, message: PHONE_LINK_CLOSED, linkClosed: true }); return; }
    req.user = { userId: grant.userId, email: '' };
    req.phoneUpload = { id: grant.id, projectId: grant.projectId };
    next();
  } catch (e) {
    logger.error('Phone upload link check failed', e as Error);
    res.status(500).json({ success: false, message: 'Upload request failed' });
  }
}

/** Only a phone link (the phone page's own info call). */
export async function phoneOnly(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (req.headers[PHONE_HEADER] === undefined) { res.status(401).json({ success: false, message: PHONE_LINK_CLOSED, linkClosed: true }); return; }
  await protectOrPhone(req, res, next);
}
