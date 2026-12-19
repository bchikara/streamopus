import { api } from '@/lib/api';
import { getData } from '@/lib/net/loadError';

/** GET /api/billing, the plan list, and the billing actions (backend controllers/billingController.ts). */

export type PaidPlanId = 'creator' | 'pro' | 'business';
export type Interval = 'month' | 'year';

/** One plan exactly as backend config/plans.ts has it (GET /api/billing/plans and GET /api/billing). */
export interface PlanInfo {
  id: 'free' | PaidPlanId; name: string; price: number; aiHours: number; streamHours: number; storageGb: number;
  members?: number; producers?: number; maxQuality?: string; maxFps?: number; avatarMinutes?: number; backupCopy?: boolean; aiWritingUsd?: number;
}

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

/** The one optional "why" when cancelling; the values are Stripe's cancellation feedback reasons. */
export const CANCEL_REASONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'too_expensive', label: 'It costs too much' },
  { value: 'unused', label: 'I do not use it enough' },
  { value: 'missing_features', label: 'Something I need is missing' },
  { value: 'switched_service', label: 'I am moving to another tool' },
  { value: 'too_complex', label: 'It is hard to use' },
  { value: 'low_quality', label: 'Quality problems' },
  { value: 'other', label: 'Something else' },
];

export type ChangeResult = { ok: true; billing: BillingSummary } | { ok: false; message: string };

async function change(path: string, body?: unknown): Promise<ChangeResult> {
  const r = await api.post<unknown>(path, body);
  const b = r as unknown as { success?: boolean; billing?: BillingSummary; message?: string };
  if (b.success === false || !b.billing) return { ok: false, message: b.message || 'That did not work. Try again in a minute.' };
  return { ok: true, billing: b.billing };
}

/** Cancel at the end of the period (the plan keeps working until then). */
export const cancelPlan = (reason?: string) => change('/api/billing/cancel', reason ? { reason } : {});
/** Undo a cancel before the period ends. */
export const reactivatePlan = () => change('/api/billing/reactivate');

export interface PublicPlans { plans: PlanInfo[]; trialDays: number; graceDays: number; configured: boolean; offered: Record<PaidPlanId, Interval[]> }

/** GET /api/billing/plans: the plans as the server applies them (public, no sign-in). */
export function loadPublicPlans(): Promise<PublicPlans> {
  return getData('/api/billing/plans', (b) => (Array.isArray(b.plans)
    ? { plans: b.plans as PlanInfo[], trialDays: Number(b.trialDays) || 0, graceDays: Number(b.graceDays) || 0, configured: b.configured === true, offered: (b.offered ?? {}) as Record<PaidPlanId, Interval[]> }
    : undefined));
}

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
  if (s.status === 'active') return { text: s.cancelAtPeriodEnd ? `Ends on ${day(s.currentPeriodEnd)}. You will not be charged again, and you keep everything in the plan until then.` : `Renews on ${day(s.currentPeriodEnd)}. We email you before it does.`, urgent: false };
  if (s.status === 'canceled') return { text: 'Your subscription has ended.', urgent: false };
  return { text: 'Your subscription is waiting on a payment. Open Manage billing to finish it.', urgent: false };
}
