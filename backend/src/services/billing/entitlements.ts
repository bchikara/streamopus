import mongoose from 'mongoose';
import type { Response } from 'express';
import { env } from '../../config/env';
import { planOf, type Plan, type PlanId } from '../../config/plans';
import User from '../../models/User';
import type { BillingState } from '../../utils/billing/billingRules';
import type { Comp } from '../../utils/billing/comp';
import {
  accessOf, featureRefusal, refusalFor, trialEndFrom,
  type Access, type GatedAction, type PlanFeature, type Refusal,
} from '../../utils/billing/entitlement';

/**
 * The account side of utils/billing/entitlement.ts: reads an account's
 * plan, billing and trial, answers what it may do, and refuses gated work
 * with one shape every screen understands:
 *   402 { success: false, code: 'read-only' | 'plan-feature', action?, feature?, message, error }
 * The read-only lock and the feature gates refuse only when USAGE_ENFORCE is
 * on, like every other limit. Gates always check the payer of the resource
 * acted on (services/billing/payers.ts; middleware/planGate.ts), never a guest.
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

/** Background autopilot (Publisher, Engager): fail closed, a missing payer (no workspace, or it was deleted) never runs. */
export async function autopilotAllowed(payerId: string | null | undefined): Promise<boolean> {
  if (!payerId) return false;
  return payerAllows(payerId, 'autopilot');
}

export function sendRefusal(res: Response, r: Refusal): void {
  res.status(r.status).json({ success: false, code: r.code, ...(r.action ? { action: r.action } : {}), ...(r.feature ? { feature: r.feature } : {}), message: r.message, error: r.message });
}

