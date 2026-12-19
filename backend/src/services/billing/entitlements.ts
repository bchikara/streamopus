import mongoose from 'mongoose';
import type { NextFunction, Request, Response } from 'express';
import { env } from '../../config/env';
import { planOf, type Plan, type PlanId } from '../../config/plans';
import User from '../../models/User';
import type { BillingState } from '../../utils/billing/billingRules';
import type { Comp } from '../../utils/billing/comp';
import {
  accessOf, featureRefusal, refusalFor, trialEndFrom,
  type Access, type GatedAction, type PlanFeature, type Refusal,
} from '../../utils/billing/entitlement';
import { logger } from '../../utils/logger';
import { currentWorkspace } from '../workspaceAccess';

/**
 * The account side of utils/billing/entitlement.ts: reads an account's
 * plan, billing and trial, answers what it may do, and refuses gated work
 * with one shape every screen understands:
 *   402 { success: false, code: 'read-only' | 'plan-feature', action?, feature?, message, error }
 * The read-only lock and the feature gates refuse only when USAGE_ENFORCE is
 * on, like every other limit. Gates always check the payer (the host of the
 * session, or the owner of the workspace), never a guest.
 */

interface Row { plan?: PlanId; billing?: BillingState; comp?: Comp | null; trialEndsAt?: Date | null }

const READ_ONLY_ACCESS: Access = accessOf({ trialEndsAt: new Date(0) }, new Date(0), 0);

/** The account's access now. An id that is not an account is read-only. */
export async function accessFor(userId: string, now = new Date()): Promise<Access> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return READ_ONLY_ACCESS;
  const u = await User.findById(userId).select('plan billing comp trialEndsAt').lean<Row>();
  if (!u) return READ_ONLY_ACCESS;
  return accessOf(u, now, env.BILLING_GRACE_DAYS);
}

export const planOfUser = async (userId: string): Promise<Plan> => planOf((await accessFor(userId)).planId);

/** Starts the trial of an account that has none yet (new accounts, and older ones on their first sign-in after the release). */
export async function startTrialIfMissing(userId: unknown, now = new Date()): Promise<void> {
  const id = userId == null ? '' : String(userId);
  if (!mongoose.Types.ObjectId.isValid(id)) return;
  await User.updateOne(
    { _id: new mongoose.Types.ObjectId(id), trialEndsAt: { $exists: false }, provider: { $ne: 'guest' } },
    { $set: { trialEndsAt: trialEndFrom(now) } },
  );
}

/** Who pays for what a signed-in person does outside a session: the owner of the workspace they are in (themselves on their own). */
export async function payerForUser(userId: string): Promise<string> {
  try {
    const { ws } = await currentWorkspace(userId);
    return ws.ownerId ? String(ws.ownerId) : userId;
  } catch (e) {
    logger.warn('Payer lookup failed; using the person', { error: (e as Error).message });
    return userId;
  }
}

/** The read-only refusal for the payer, or null when the work may go ahead. */
export async function refuseReadOnly(payerId: string, action: GatedAction): Promise<Refusal | null> {
  if (!env.USAGE_ENFORCE) return null;
  return refusalFor(await accessFor(payerId), action, true);
}

/** The refusal for a plan feature (autopilot, webinars, large meetings), or null. */
export async function refuseFeature(payerId: string, feature: PlanFeature): Promise<Refusal | null> {
  if (!env.USAGE_ENFORCE) return null;
  const access = await accessFor(payerId);
  return refusalFor(access, 'ai', true) ?? featureRefusal(planOf(access.planId), feature, true);
}

/**
 * Whether background work the payer set up may keep running on its own (the
 * Publisher and Engager on autopilot): false once the plan lacks the feature
 * or the account is read-only, so the work waits for a person instead.
 */
export async function payerAllows(payerId: string, feature: PlanFeature): Promise<boolean> {
  if (!env.USAGE_ENFORCE) return true;
  return !(await refuseFeature(payerId, feature));
}

export function sendRefusal(res: Response, r: Refusal): void {
  res.status(r.status).json({ success: false, code: r.code, ...(r.action ? { action: r.action } : {}), ...(r.feature ? { feature: r.feature } : {}), message: r.message, error: r.message });
}

/**
 * Route guard for a plan feature: refuses when `when(req)` says the request
 * turns the feature on (autopilot on, a webinar set up) and the payer's plan
 * lacks it. Turning a feature off is never refused.
 */
export function requireFeature(feature: PlanFeature, when: (req: Request) => boolean = () => true) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user?.userId;
      if (!userId || !env.USAGE_ENFORCE || !when(req)) { next(); return; }
      const refused = await refuseFeature(await payerForUser(String(userId)), feature);
      if (refused) { sendRefusal(res, refused); return; }
      next();
    } catch (e) {
      logger.error('Plan feature check failed', e as Error);
      res.status(500).json({ success: false, message: 'Could not check your plan' });
    }
  };
}

/**
 * Route guard: refuses `action` when the payer of the signed-in person is
 * read-only. For routes whose work is billed to the person's workspace
 * (exports, clips, posts, AI). Session work (recording, going live) is
 * checked against the session's host where it starts.
 */
export function requireActive(action: GatedAction) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user?.userId;
      if (!userId || !env.USAGE_ENFORCE) { next(); return; }
      const refused = await refuseReadOnly(await payerForUser(String(userId)), action);
      if (refused) { sendRefusal(res, refused); return; }
      next();
    } catch (e) {
      logger.error('Plan check failed', e as Error);
      res.status(500).json({ success: false, message: 'Could not check your plan' });
    }
  };
}
