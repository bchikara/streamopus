import type { BillingState, Notice } from '../../utils/billing/billingRules';
import { RENEWAL_LEAD_DAYS, renewalDue } from '../lifecycle/lifecycleRules';

/**
 * Which billing reminder a subscription is due now (pure; checked in
 * services/lifecycle/__checks__/lifecycle-rules.check.ts): a trial ending in
 * 3 days, a yearly renewal in 7, a monthly one in 3. A plan set to end gets
 * none, because nothing will be charged.
 */

/** The reminder this subscription is due now, or null. */
export function reminderFor(b: BillingState, now: Date): { notice: Notice; end: Date } | null {
  if (b.cancelAtPeriodEnd) return null;
  if (b.status === 'trialing' && b.trialEnd && renewalDue(b.trialEnd, RENEWAL_LEAD_DAYS.trial, now)) {
    return { notice: { kind: 'trial_ending', plan: b.plan, trialEnd: b.trialEnd }, end: b.trialEnd };
  }
  const lead = b.interval === 'year' ? RENEWAL_LEAD_DAYS.year : RENEWAL_LEAD_DAYS.month;
  if (b.status === 'active' && b.currentPeriodEnd && renewalDue(b.currentPeriodEnd, lead, now)) {
    return { notice: { kind: 'renewal_reminder', plan: b.plan, interval: b.interval, renewsAt: b.currentPeriodEnd }, end: b.currentPeriodEnd };
  }
  return null;
}

