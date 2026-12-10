import type { NextFunction, Request, Response } from 'express';
import { verifyAccessToken } from '../utils/jwt';
import { extractToken } from './authMiddleware';
import { isViewAsExit, viewAsMayRequest } from '../utils/viewAsRoutes';
import { readOnly, type ReadOnlyStore } from '../startup/readOnlyGuard';
import { logger } from '../utils/logger';

/**
 * "View as user" is read only (Stripe's and Intercom's impersonation: look,
 * never touch). Mounted on every route, before any of them: a request whose
 * sign-in is a view-as token (utils/jwt generateViewAsToken) is refused with
 * 403 unless it is on the allowlist of reads (utils/viewAsRoutes.ts) or one of
 * the two ways out (end the view, refresh back to the staff member's own
 * sign-in). Reads run inside the read-only store (startup/readOnlyGuard.ts):
 * a database write, queue add, storage write, email, Stripe or platform call
 * or socket emit started by the read throws, and an error answer from a
 * handler that hit one becomes the same 403. Sockets refuse view-as tokens on
 * their own (services/socketService.ts).
 */

export const VIEW_AS_REFUSED = { success: false, code: 'view-as-read-only', message: 'Not available while viewing as this person.' } as const;

function viewAsOf(req: Request): string | null {
  const token = extractToken(req);
  if (!token) return null;
  try { return verifyAccessToken(token).va ?? null; } catch { return null; }
}

/** A handler that failed because a side effect was refused answers 403, whatever status it chose. */
function answerRefusals(req: Request, res: Response, store: ReadOnlyStore): void {
  const json = res.json.bind(res);
  res.json = (body: unknown): Response => {
    if (store.refused.length && res.statusCode >= 400) return json.call(res.status(403), VIEW_AS_REFUSED);
    return json(body);
  };
  res.on('finish', () => {
    if (store.refused.length) logger.warn('View as: side effect refused', { path: req.originalUrl.split('?')[0], status: res.statusCode, refused: store.refused });
  });
}

export function viewAsGuard(req: Request, res: Response, next: NextFunction): void {
  const staffId = viewAsOf(req);
  if (!staffId) { next(); return; }
  if (!viewAsMayRequest(req.method, req.path)) {
    logger.debug('View as: not available', { method: req.method, path: req.path });
    res.status(403).json(VIEW_AS_REFUSED);
    return;
  }
  // The two ways out write (the audit line, the staff member's own refreshed sign-in); everything else only reads.
  if (isViewAsExit(req.method, req.path)) { next(); return; }
  const store: ReadOnlyStore = { viewAs: staffId, refused: [] };
  answerRefusals(req, res, store);
  readOnly.run(store, () => next());
}
