import type { Request, Response } from 'express';
import { logger } from '../utils/logger';
import { ConfirmError, confirmationView, declineConfirmation, redeemConfirmation } from '../services/agent/confirm';
import { auditDecision } from '../services/agent/audit';

/**
 * The person's Approve / Decline on an action an "Ask Cue" run prepared
 * (services/agent/confirm.ts). Behind the person's sign-in only: an agent
 * sign-in is refused here (and cannot reach the route at all,
 * utils/agentRoutes.ts), a staff "view as" sign-in cannot write
 * (middleware/viewAsGuard.ts), and a cookie request from another site is
 * refused (middleware/origin.ts).
 */

function fail(res: Response, e: unknown, what: string): void {
  if (e instanceof ConfirmError) { res.status(e.status).json({ success: false, code: e.code, message: e.message }); return; }
  logger.error(`Agent approval: ${what} failed`, e as Error);
  res.status(500).json({ success: false, message: `Could not ${what}. Try again.` });
}

function personOnly(req: Request, res: Response): string | null {
  if (!req.user || req.user.agentRunId) { res.status(403).json({ success: false, message: 'Only the person can approve this.' }); return null; }
  return req.user.userId;
}

/** POST /api/agent/confirmations/:id/confirm {token, edits?}: runs the prepared action once (with the person's own word or privacy changes, services/agent/approvalEdits.ts). */
export const postConfirm = async (req: Request, res: Response): Promise<void> => {
  const userId = personOnly(req, res);
  if (!userId) return;
  try {
    const body = req.body as { token?: unknown; edits?: unknown } | undefined;
    const c = await redeemConfirmation(userId, String(req.params.id), body?.token, undefined, body?.edits);
    const ok = c.status === 'done';
    auditDecision(userId, String(c.runId), c.tool, 'approved', c.result?.status);
    res.status(ok ? 200 : c.status === 'pending' ? 502 : 409).json({ success: ok, confirmation: confirmationView(c), ...(ok ? {} : { message: c.result?.message ?? 'It did not go through. Try again.' }) });
  } catch (e) { fail(res, e, 'approve it'); }
};

/** POST /api/agent/confirmations/:id/decline: nothing is done; the approval cannot be used any more. */
export const postDecline = async (req: Request, res: Response): Promise<void> => {
  const userId = personOnly(req, res);
  if (!userId) return;
  try {
    const c = await declineConfirmation(userId, String(req.params.id));
    auditDecision(userId, String(c.runId), c.tool, 'declined');
    res.json({ success: true, confirmation: confirmationView(c) });
  } catch (e) { fail(res, e, 'decline it'); }
};
