import { PLANS, TRIAL, type Plan, type PlanId } from '../../config/plans';
import { effectivePlanId, type BillingState } from './billingRules';
import { withComp, type Comp } from './comp';

/**
 * Who may do what (owner decision 2026-12-19, docs/PRICING.md), pure so
 * __checks__/entitlement.check.ts runs it alone:
 *  - a paying account (live subscription, plan set by staff, or a comp) has its plan;
 *  - otherwise the 14-day trial (TRIAL.days) has the whole product within the trial caps;
 *  - after the trial without paying, or after a paid plan ends, the account is
 *    read-only: sign in, watch and download, but no recording, going live,
 *    exports, publishing, AI jobs or invites until it pays.
 * Guests are never asked: every gate checks the account that pays for the
 * show (the host or the workspace owner), never the person joining it.
 */

export type AccessState = 'paid' | 'trial' | 'read-only';

/** What a gate is about, for the refusal's words and the upgrade dialog. */
export type GatedAction = 'record' | 'live' | 'export' | 'publish' | 'ai' | 'invite' | 'upload' | 'schedule';

export type PlanFeature = 'autopilot' | 'webinars' | 'largeMeetings';

export interface AccountFacts {
  plan?: PlanId;
  billing?: BillingState;
  comp?: Comp | null;
  trialEndsAt?: Date | null;
}

export interface Access {
  state: AccessState;
  /** The plan the limits follow: the paid plan, `trial`, or `free` (read-only). */
  planId: PlanId;
  /** When the trial ends (or ended); null while it has not started (an older account not seen since the release). */
  trialEndsAt: Date | null;
  /** Whole days of trial left, counting today; null when not on the trial. */
  daysLeft: number | null;
  /** Why the account is read-only: its trial ended, or a paid plan ended. */
  reason: 'trial-ended' | 'plan-ended' | null;
  /** When the account became read-only. */
  readOnlySince: Date | null;
  /** The earliest day its files may be moved to the Trash (TRIAL.keepDays after it became read-only). */
  keptUntil: Date | null;
}

const DAY = 86_400_000;

/** An account that has had a subscription has had its turn: a missing trial date does not give it a new trial. */
const hadPaid = (b: BillingState | undefined): boolean => Boolean(b?.subscriptionId || b?.trialUsed);

const later = (a: Date | null | undefined, b: Date | null | undefined): Date | null => {
  if (!a) return b ?? null;
  if (!b) return a;
  return a.getTime() >= b.getTime() ? a : b;
};

/** Trial end for an account whose trial starts now. */
export const trialEndFrom = (start: Date): Date => new Date(start.getTime() + TRIAL.days * DAY);

function readOnly(a: AccountFacts, reason: 'trial-ended' | 'plan-ended', now: Date): Access {
  const paidEnd = a.billing?.currentPeriodEnd ? new Date(a.billing.currentPeriodEnd) : null;
  const since = later(a.trialEndsAt ? new Date(a.trialEndsAt) : null, paidEnd && paidEnd.getTime() <= now.getTime() ? paidEnd : null) ?? now;
  return {
    state: 'read-only', planId: 'free', trialEndsAt: a.trialEndsAt ? new Date(a.trialEndsAt) : null, daysLeft: null, reason,
    readOnlySince: since, keptUntil: new Date(since.getTime() + TRIAL.keepDays * DAY),
  };
}

export function accessOf(a: AccountFacts, now: Date, graceDays: number): Access {
  const paid = withComp(effectivePlanId(a.plan, a.billing, graceDays, now), a.comp, now.getTime());
  const trialEndsAt = a.trialEndsAt ? new Date(a.trialEndsAt) : null;
  const base = { trialEndsAt, reason: null, readOnlySince: null, keptUntil: null };
  if (paid !== 'free' && paid !== 'trial') return { ...base, state: 'paid', planId: paid, daysLeft: null };
  if (!trialEndsAt) {
    if (hadPaid(a.billing)) return readOnly(a, 'plan-ended', now);
    return { ...base, state: 'trial', planId: 'trial', daysLeft: TRIAL.days };
  }
  const left = trialEndsAt.getTime() - now.getTime();
  if (left > 0) return { ...base, state: 'trial', planId: 'trial', daysLeft: Math.max(1, Math.ceil(left / DAY)) };
  return readOnly(a, hadPaid(a.billing) && (a.billing?.currentPeriodEnd?.getTime() ?? 0) > trialEndsAt.getTime() ? 'plan-ended' : 'trial-ended', now);
}

export const planOfAccess = (a: Access): Plan => PLANS[a.planId];

const DOING: Record<GatedAction, string> = {
  record: 'Recording',
  live: 'Going live',
  export: 'Exporting',
  publish: 'Publishing',
  ai: 'AI work',
  invite: 'Inviting people',
  upload: 'Adding new files',
  schedule: 'Scheduling new sessions',
};

/** The words a read-only refusal shows: what stopped, why, and that nothing is lost. */
export function readOnlyMessage(action: GatedAction, reason: Access['reason']): string {
  const why = reason === 'plan-ended' ? 'Your plan has ended' : 'Your free trial has ended';
  return `${why}, so ${DOING[action].toLowerCase()} is paused. Choose a plan to carry on. Everything you made is still here to watch and download.`;
}

export interface Refusal { status: 402; code: 'read-only' | 'plan-feature'; action?: GatedAction; feature?: PlanFeature; message: string }

/** The refusal for `action`, or null when it may go ahead. Only enforced where limits are (USAGE_ENFORCE). */
export function refusalFor(access: Access, action: GatedAction, enforced: boolean): Refusal | null {
  if (!enforced || access.state !== 'read-only') return null;
  return { status: 402, code: 'read-only', action, message: readOnlyMessage(action, access.reason) };
}

const FEATURE_WORDS: Record<PlanFeature, string> = {
  autopilot: 'Autopilot (Clipper, Publisher and Engager running on their own) is part of the Pro and Business plans.',
  webinars: 'Webinars are part of the Business plan.',
  largeMeetings: 'Large meetings are part of the Business plan.',
};

/** The words of a plan-feature refusal. */
export const featureMessage = (feature: PlanFeature): string => `${FEATURE_WORDS[feature]} Choose a plan to turn it on.`;

/** A feature only some plans have (autopilot, webinars, large meetings), or null when the plan includes it. */
export function featureRefusal(plan: Plan, feature: PlanFeature, enforced: boolean): Refusal | null {
  if (!enforced || plan[feature]) return null;
  return { status: 402, code: 'plan-feature', feature, message: featureMessage(feature) };
}

/** The "Made with Cue" end card and badge: always on the trial and read-only; a paid plan may turn it off. */
export const watermarkForced = (plan: Plan): boolean => plan.watermark;
