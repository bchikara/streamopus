import mongoose from 'mongoose';
import type { NextFunction, Request, Response } from 'express';
import { env } from '../../config/env';
import Session from '../../models/Session';
import type { GatedAction, Refusal } from '../../utils/billing/entitlement';
import { logger } from '../../utils/logger';
import { showPayerId } from '../export/proCodecLimits';
import { refuseReadOnly, sendRefusal } from './entitlements';

/**
 * The read-only gate for work in a session (recording, going live, inviting):
 * checked against the account that pays for the session's show (its workspace
 * owner, or the host), never against whoever pressed the button, so a guest
 * or producer is never asked for a plan and a guest's own trial never matters.
 */

export async function sessionPayer(session: { userId?: unknown; projectId?: unknown }): Promise<string> {
  return (session.projectId ? await showPayerId(session.projectId) : null) ?? String(session.userId ?? '');
}

export async function refuseForSession(session: { userId?: unknown; projectId?: unknown }, action: GatedAction): Promise<Refusal | null> {
  return refuseReadOnly(await sessionPayer(session), action);
}

/**
 * Route guard for `/sessions/:id/...` work billed to the session's payer
 * (invites): a producer helping someone else's show is never asked about
 * their own trial. An unknown session goes on to the handler's own 404.
 */
export function requireActiveSession(action: GatedAction) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!env.USAGE_ENFORCE || !mongoose.Types.ObjectId.isValid(String(req.params.id))) { next(); return; }
      const session = await Session.findById(req.params.id).select('userId projectId').lean<{ userId?: unknown; projectId?: unknown } | null>();
      const refused = session ? await refuseForSession(session, action) : null;
      if (refused) { sendRefusal(res, refused); return; }
      next();
    } catch (e) {
      logger.error('Session plan check failed', e as Error);
      res.status(500).json({ success: false, message: 'Could not check the plan' });
    }
  };
}

/** The socket line a refused take or countdown shows: calm, with the code the studio turns into "Choose a plan". */
export const blockedPayload = (sessionId: string, r: Refusal) => ({ sessionId, waitingFor: [] as string[], message: r.message, code: r.code });
