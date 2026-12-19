import type { Request, Response } from 'express';
import User from '../../models/User';
import { generateViewAsToken, verifyAccessToken } from '../../utils/jwt';
import { VIEW_AS_MINUTES } from '../../utils/trustRules';
import { clearAccessCookie, setViewAsCookie } from '../signInSession';
import { staffAudit } from '../trust/audit';

/**
 * "View as user" (Stripe's "view as", Intercom's impersonation): staff see the
 * app as the person sees it, to answer a support question, and can change
 * nothing. The browser's access cookie becomes a VIEW_AS_MINUTES read-only
 * token carrying the staff member's id (`va`); writes are refused for it on
 * every route (middleware/viewAsGuard.ts) and in Mongoose
 * (startup/readOnlyGuard.ts), sockets refuse it, and it never gets a refresh
 * token, so it ends by itself. Start and end are audit-logged. The app shows
 * a banner while it lasts (frontend components/tape/admin/ViewAsBanner.tsx).
 */

export interface ViewAsStart { until: string; name: string; email: string }

export async function startViewAs(res: Response, staffId: string, userId: string, note: string): Promise<ViewAsStart | null> {
  const user = await User.findById(userId);
  if (!user) return null;
  await staffAudit({ actorId: staffId, action: 'user.view-as', userId, detail: note || `read only, ${VIEW_AS_MINUTES} min` });
  setViewAsCookie(res, generateViewAsToken(user, staffId, VIEW_AS_MINUTES));
  return { until: new Date(Date.now() + VIEW_AS_MINUTES * 60_000).toISOString(), name: user.name, email: user.email };
}

/** The view-as behind this request's sign-in, if any (for the banner). */
export function viewAsOfRequest(req: Request): { staffId: string; userId: string; until: string } | null {
  const raw: unknown = req.cookies?.accessToken;
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const d = verifyAccessToken(raw) as { va?: string; userId: string; exp?: number };
    return d.va ? { staffId: d.va, userId: d.userId, until: new Date((d.exp ?? 0) * 1000).toISOString() } : null;
  } catch { return null; }
}

/** POST /api/auth/view-as/end: logged, then the access cookie goes; the page refreshes back to the staff member's own sign-in. */
export async function endViewAs(req: Request, res: Response): Promise<boolean> {
  const v = viewAsOfRequest(req);
  if (!v) return false;
  await staffAudit({ actorId: v.staffId, action: 'user.view-as-end', userId: v.userId });
  clearAccessCookie(res);
  return true;
}
