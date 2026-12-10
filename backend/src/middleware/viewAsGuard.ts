import type { NextFunction, Request, Response } from 'express';
import { verifyAccessToken } from '../utils/jwt';
import { viewAsAllows } from '../utils/trustRules';
import { readOnly } from '../startup/readOnlyGuard';

/**
 * "View as user" is read only (Stripe's and Intercom's impersonation: look,
 * never touch). Mounted on every route, before any of them: a request whose
 * sign-in is a view-as token (utils/jwt generateViewAsToken) is refused with
 * 403 unless it is a read, or the two ways out (end the view, refresh back to
 * the staff member's own sign-in). Reads then run inside the read-only store,
 * so a Mongoose write started by a read throws (startup/readOnlyGuard.ts).
 * Sockets refuse view-as tokens on their own (services/socketService.ts).
 */

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

function tokenOf(req: Request): string | undefined {
  const cookie: unknown = req.cookies?.accessToken;
  if (typeof cookie === 'string' && cookie) return cookie;
  const h = req.headers.authorization;
  return h?.startsWith('Bearer ') ? h.slice(7) : undefined;
}

function viewAsOf(req: Request): string | null {
  const token = tokenOf(req);
  if (!token) return null;
  try { return verifyAccessToken(token).va ?? null; } catch { return null; }
}

export function viewAsGuard(req: Request, res: Response, next: NextFunction): void {
  const staffId = viewAsOf(req);
  if (!staffId) { next(); return; }
  if (!viewAsAllows(req.method, req.path)) {
    res.status(403).json({ success: false, code: 'view-as-read-only', message: 'You are viewing as this person. Nothing can be changed.' });
    return;
  }
  // The two ways out write (the audit line, the staff member's own refreshed sign-in); everything else is a read.
  if (SAFE.has(req.method.toUpperCase())) readOnly.run({ viewAs: staffId }, () => next());
  else next();
}
