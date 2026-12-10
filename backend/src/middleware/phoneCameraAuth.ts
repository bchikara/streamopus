import type { NextFunction, Request, Response } from 'express';
import { protectOrPhone } from './phoneUploadAuth';
import { protect } from './authMiddleware';
import { openCamera } from '../services/phoneCamera';
import { CAMERA_ENDED } from '../utils/phoneCameraToken';
import { logger } from '../utils/logger';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- global augmentation of Express.Request has no ES-module equivalent
  namespace Express {
    interface Request {
      /** Set when the request came from a phone used as someone's camera (services/phoneCamera.ts). */
      phoneCamera?: { id: string; sessionId: string; projectId: string | null; userId: string; activeTake: string | null };
    }
  }
}

export const CAMERA_HEADER = 'x-camera-key';

/**
 * A phone camera (header X-Camera-Key) acts as its owner, but only for its
 * own take segments of its own session (controllers/multipartController.ts,
 * takeController.ts). Anything else falls through to `next` (sign-in or the
 * "From your phone" link).
 */
function withCamera(fallback: (req: Request, res: Response, next: NextFunction) => Promise<void> | void) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const raw = req.headers[CAMERA_HEADER];
    if (raw === undefined) { await fallback(req, res, next); return; }
    try {
      const grant = await openCamera(Array.isArray(raw) ? raw[0] : raw);
      if (!grant) { res.status(401).json({ success: false, message: CAMERA_ENDED, cameraClosed: true }); return; }
      req.user = { userId: grant.userId, email: '' };
      req.phoneCamera = { id: grant.id, sessionId: grant.sessionId, projectId: grant.projectId, userId: grant.userId, activeTake: grant.session.activeRecordingId ?? null };
      next();
    } catch (e) {
      logger.error('Phone camera check failed', e as Error);
      res.status(500).json({ success: false, message: 'Request failed' });
    }
  };
}

/** Uploads: signed in, a "From your phone" link, or a phone camera. */
export const protectOrDevice = withCamera(protectOrPhone);
/** Takes: signed in, or a phone camera. */
export const protectOrCamera = withCamera(protect);

/** Only a phone camera (the phone page's own calls). */
export async function cameraOnly(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (req.headers[CAMERA_HEADER] === undefined) { res.status(401).json({ success: false, message: CAMERA_ENDED, cameraClosed: true }); return; }
  await protectOrCamera(req, res, next);
}
