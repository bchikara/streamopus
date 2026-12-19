import type { NextFunction, Request, RequestHandler, Response } from 'express';

/**
 * Runs `guard` only for a 3D model upload (multipart field `want=model`, read by multer before
 * this), so the scene asset route keeps its rules for pictures, videos and sounds while models
 * get theirs (routes/setupRoutes.ts, services/modelAssets.ts).
 */
export const forModels = (guard: RequestHandler) => (req: Request, res: Response, next: NextFunction): void => {
  if ((req.body as { want?: unknown } | undefined)?.want === 'model') { void guard(req, res, next); return; }
  next();
};
