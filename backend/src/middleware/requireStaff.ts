import type { NextFunction, Request, Response } from 'express';
import { requireSupportStaff } from '../services/support/supportStaff';

/**
 * The admin console and the trust queue (routes/adminRoutes.ts): after
 * `protect`, the same staff list as the support inbox (SUPPORT_STAFF_IDS plus
 * ADMIN_USER_ID, services/support/supportStaff.ts): nobody listed = 404, not
 * staff = 403. Checked on the server for every request; the client is never
 * trusted. A "view as" sign-in never reaches staff routes, even when the
 * person viewed is staff.
 */
export function requireStaff(req: Request, res: Response, next: NextFunction): void {
  if (req.user?.viewAs) { res.status(403).json({ success: false, code: 'view-as-read-only', message: 'End "view as" to use the admin console.' }); return; }
  requireSupportStaff(req, res, next);
}
