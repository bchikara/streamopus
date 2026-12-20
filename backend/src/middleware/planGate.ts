import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env';
import { refuseFeature, refuseReadOnly, sendRefusal } from '../services/billing/entitlements';
import { SHOW_OF, type PayerResolver } from '../services/billing/payers';
import { isGuestOnly } from '../services/access/guestRole';
import type { GatedAction, PlanFeature } from '../utils/billing/entitlement';
import { logger } from '../utils/logger';

/**
 * Route guards for the trial and plans (utils/billing/entitlement.ts). Each
 * names the resource's payer (services/billing/payers.ts PAYER): a recording,
 * clip or edit pays by its show, a post or draft by its workspace, a session
 * by its show or host. Never the caller's current workspace for a resource
 * that lives elsewhere (security review 2026-12-19). Fail closed: a resolver
 * that finds no resource or no payer answers 404 here (never "allowed").
 * Refuse only with USAGE_ENFORCE.
 */

const notFound = (res: Response): void => { res.status(404).json({ success: false, message: 'Not found' }); };

/** Guests on one show never use AI features (owner default; Descript keeps AI from guests too). Always on, not only with USAGE_ENFORCE. */
async function guestAiRefused(req: Request, payerOf: PayerResolver): Promise<boolean> {
  const showOf = SHOW_OF.get(payerOf);
  if (!showOf || !req.user?.userId) return false;
  return isGuestOnly(String(req.user.userId), await showOf(req));
}

/** Refuses `action` (402 read-only) when the resource's payer is read-only; 'ai' is also refused (403 guest-no-ai) to show guests. */
export function requireActive(action: GatedAction, payerOf: PayerResolver) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (action === 'ai' && await guestAiRefused(req, payerOf)) {
        res.status(403).json({ success: false, code: 'guest-no-ai', message: 'Guests on a show cannot use AI features. Ask whoever shared it to run this.' });
        return;
      }
      if (!req.user?.userId || !env.USAGE_ENFORCE) { next(); return; }
      const payer = await payerOf(req);
      // Fail closed: no resource, or no account that pays for it, is never allowed through.
      if (!payer) { notFound(res); return; }
      const refused = await refuseReadOnly(payer, action);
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
      if (!payer) { notFound(res); return; }
      const refused = await refuseFeature(payer, feature);
      if (refused) { sendRefusal(res, refused); return; }
      next();
    } catch (e) {
      logger.error('Plan feature check failed', e as Error);
      res.status(500).json({ success: false, message: 'Could not check the plan' });
    }
  };
}
