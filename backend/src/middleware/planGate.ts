import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env';
import { refuseFeature, refuseReadOnly, sendRefusal } from '../services/billing/entitlements';
import type { PayerResolver } from '../services/billing/payers';
import type { GatedAction, PlanFeature } from '../utils/billing/entitlement';
import { logger } from '../utils/logger';

/**
 * Route guards for the trial and plans (utils/billing/entitlement.ts). Each
 * names the resource's payer (services/billing/payers.ts PAYER): a recording,
 * clip or edit pays by its show, a post or draft by its workspace, a session
 * by its show or host. Never the caller's current workspace for a resource
 * that lives elsewhere (security review 2026-12-19). A resolver that finds
 * nothing lets the handler answer its own 404. Refuse only with USAGE_ENFORCE.
 */

/** Refuses `action` (402 read-only) when the resource's payer is read-only. */
export function requireActive(action: GatedAction, payerOf: PayerResolver) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user?.userId || !env.USAGE_ENFORCE) { next(); return; }
      const payer = await payerOf(req);
      const refused = payer ? await refuseReadOnly(payer, action) : null;
      if (refused) { sendRefusal(res, refused); return; }
      next();
    } catch (e) {
      logger.error('Plan check failed', e as Error);
      res.status(500).json({ success: false, message: 'Could not check the plan' });
    }
  };
}

/**
 * Refuses (402 plan-feature) when `when(req)` says the request turns the
 * feature on (autopilot on, a webinar set up) and the resource's payer's plan
 * lacks it. Turning a feature off is never refused.
 */
export function requireFeature(feature: PlanFeature, payerOf: PayerResolver, when: (req: Request) => boolean = () => true) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user?.userId || !env.USAGE_ENFORCE || !when(req)) { next(); return; }
      const payer = await payerOf(req);
      const refused = payer ? await refuseFeature(payer, feature) : null;
      if (refused) { sendRefusal(res, refused); return; }
      next();
    } catch (e) {
      logger.error('Plan feature check failed', e as Error);
      res.status(500).json({ success: false, message: 'Could not check the plan' });
    }
  };
}
