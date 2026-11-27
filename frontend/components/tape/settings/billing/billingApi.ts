import { api } from '@/lib/api';
import { getData } from '@/lib/net/loadError';

/** GET /api/billing and the two billing actions (backend controllers/billingController.ts). */

export type PaidPlanId = 'creator' | 'pro' | 'business';
export type Interval = 'month' | 'year';

export interface PlanInfo { id: 'free' | PaidPlanId; name: string; price: number; aiHours: number; streamHours: number; storageGb: number; members?: number; maxQuality?: string; maxFps?: number }

export interface UsageReport {
  plan: PlanInfo; period: string; enforced: boolean;
  ai: { usedSeconds: number; limitSeconds: number };
  stream: { usedSeconds: number; limitSeconds: number };
  storage: { usedBytes: number; limitBytes: number };
}

export interface Subscription {
  plan?: PaidPlanId; interval?: Interval; status?: 'active' | 'trialing' | 'past_due' | 'canceled' | 'incomplete' | 'unpaid' | 'paused';
  currentPeriodEnd?: string; cancelAtPeriodEnd?: boolean; trialEnd?: string; graceEnds?: string | null;
}

export interface BillingSummary {
  configured: boolean;
  message?: string;
  effectivePlan: PlanInfo['id'];
  subscription: Subscription | null;
  canManage: boolean;
  offered: Record<PaidPlanId, Interval[]>;
}

export interface BillingData { billing: BillingSummary; usage: UsageReport; plans: PlanInfo[] }

export function loadBilling(): Promise<BillingData> {
  return getData('/api/billing', (b) => (b.billing && b.usage && Array.isArray(b.plans)
    ? { billing: b.billing as BillingSummary, usage: b.usage as UsageReport, plans: b.plans as PlanInfo[] }
    : undefined));
}

export type ActionResult = { ok: true; url?: string; changed?: boolean } | { ok: false; message: string };

export async function startCheckout(plan: PaidPlanId, interval: Interval): Promise<ActionResult> {
  const r = await api.post<unknown>('/api/billing/checkout', { plan, interval });
  const body = r as unknown as { success?: boolean; url?: string; changed?: boolean; message?: string };
  if (body.success === false) return { ok: false, message: body.message || 'Could not open checkout' };
  return { ok: true, url: body.url, changed: body.changed };
}

export async function openPortal(): Promise<ActionResult> {
  const r = await api.post<unknown>('/api/billing/portal');
  const body = r as unknown as { success?: boolean; url?: string; message?: string };
  if (body.success === false || !body.url) return { ok: false, message: body.message || 'Could not open billing' };
  return { ok: true, url: body.url };
}

/** Yearly is two months free (pricing page), shown from plans.ts until Stripe's own price is read. */
export const yearlyPrice = (monthly: number) => monthly * 10;

export const day = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' }) : '');

/** One calm line about the subscription, or null when there is nothing to say. */
export function statusLine(b: BillingSummary): { text: string; urgent: boolean } | null {
  const s = b.subscription;
  if (!s?.status) return null;
  if (s.status === 'trialing') return { text: `Free trial until ${day(s.trialEnd)}.${s.cancelAtPeriodEnd ? ' It will not renew.' : ''}`, urgent: false };
  if (s.status === 'past_due') {
    const over = s.graceEnds ? new Date(s.graceEnds).getTime() <= Date.now() : false;
    return over
      ? { text: 'Your last payment did not go through, so the account is on Free for now. Update your card in Manage billing and the plan comes back.', urgent: true }
      : { text: `Your last payment did not go through. Update your card by ${day(s.graceEnds)} to keep the plan.`, urgent: false };
  }
  if (s.status === 'active') return { text: s.cancelAtPeriodEnd ? `Ends on ${day(s.currentPeriodEnd)}. You keep everything in the plan until then.` : `Renews on ${day(s.currentPeriodEnd)}.`, urgent: false };
  if (s.status === 'canceled') return { text: 'Your subscription has ended.', urgent: false };
  return { text: 'Your subscription is waiting on a payment. Open Manage billing to finish it.', urgent: false };
}
