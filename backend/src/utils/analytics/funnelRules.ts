/**
 * The 14-day trial funnel (tracker grow-funnel-analytics, docs/ANALYTICS.md
 * "Trial funnel"). Pure: which analytics event marks which step, and the
 * owner dashboard's numbers built from one row per account
 * (models/FunnelProgress.ts). No database, no clock: `now` is passed in.
 */
import type { FunnelField } from '../../models/FunnelProgress';

export const DAY_MS = 86_400_000;
export const TRIAL_DAYS = 14;
const PAID = new Set(['creator', 'pro', 'business']);

export type StepId = 'signed_up' | 'verified' | 'content' | 'clip' | 'post' | 'invite' | 'agent' | 'day7' | 'paid';
export interface StepSpec { id: StepId; label: string; field: 'signedUpAt' | FunnelField }

/** The steps in trial order. Read-only (churn) is an outcome, shown apart. */
export const STEPS: readonly StepSpec[] = [
  { id: 'signed_up', label: 'Signed up', field: 'signedUpAt' },
  { id: 'verified', label: 'Email verified', field: 'verifiedAt' },
  { id: 'content', label: 'First recording or upload', field: 'contentAt' },
  { id: 'clip', label: 'First clip', field: 'clipAt' },
  { id: 'post', label: 'First post scheduled or published', field: 'postAt' },
  { id: 'invite', label: 'Invited a guest', field: 'inviteAt' },
  { id: 'agent', label: 'Ran an Ask Cue task', field: 'agentAt' },
  { id: 'day7', label: 'Active on trial day 7 or later', field: 'day7At' },
  { id: 'paid', label: 'Paid', field: 'paidAt' },
];

/** Events that can move the funnel (every other event only counts as day-7 activity). */
export const FUNNEL_EVENTS: ReadonlySet<string> = new Set([
  'signed_up', 'email_verified', 'recording_finished', 'media_added', 'clip_rendered', 'post_scheduled', 'post_published',
  'invite_sent', 'invite_link_copied', 'agent_task_run', 'app_opened', 'plan_changed', 'went_read_only',
  'studio_created', 'recording_started', 'export_finished', 'went_live',
]);

export type Props = Readonly<Record<string, number | boolean | string>>;

/** The step fields an event marks the first time it happens (plus the first paid plan). */
export function milestonesOf(event: string, props: Props): { fields: FunnelField[]; paidPlan?: string } {
  switch (event) {
    case 'email_verified': return { fields: ['verifiedAt'] };
    case 'recording_finished': case 'media_added': return { fields: ['contentAt'] };
    case 'clip_rendered': return { fields: ['clipAt'] };
    case 'post_scheduled': case 'post_published': return { fields: ['postAt'] };
    case 'invite_sent': case 'invite_link_copied': return { fields: props.role === 'guest' ? ['inviteAt'] : [] };
    case 'agent_task_run': return { fields: ['agentAt'] };
    case 'went_read_only': return { fields: ['readOnlyAt'] };
    case 'plan_changed':
      if (typeof props.to === 'string' && PAID.has(props.to) && !PAID.has(String(props.from))) return { fields: ['paidAt'], paidPlan: props.to };
      return { fields: props.to === 'free' ? ['readOnlyAt'] : [] };
    default: return { fields: [] };
  }
}

/** Any activity on trial day 7 to 13 (days counted from sign-up) marks the day-7 step. */
export function isDay7(signedUpAt: Date, at: Date): boolean {
  const days = (at.getTime() - signedUpAt.getTime()) / DAY_MS;
  return days >= 7 && days < TRIAL_DAYS;
}

export type FunnelRow = { signedUpAt: Date; via: string; paidPlan?: string; readOnlyAt?: Date } & Partial<Record<FunnelField, Date>>;

const timeOf = (r: FunnelRow, s: StepSpec): number | null => {
  const v = s.field === 'signedUpAt' ? r.signedUpAt : r[s.field];
  return v instanceof Date ? v.getTime() : null;
};

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Monday 00:00 UTC of the week holding `d`, as YYYY-MM-DD. */
export function weekOf(d: Date): string {
  const day = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day)).toISOString().slice(0, 10);
}

export interface StepView { id: StepId; label: string; reached: number; share: number; fromPrev: number; medianHoursFromPrev: number | null }
export interface CohortView { week: string; signups: number; reached: Record<StepId, number>; readOnly: number }
export interface FunnelReport {
  total: number;
  steps: StepView[];
  topDrop: { id: StepId; label: string; fromPrev: number; lost: number } | null;
  cohorts: CohortView[];
  plans: { trialsEnded: number; paid: number; rate: number; byPlan: Array<{ plan: string; paid: number; rate: number }> };
  readOnly: { count: number; share: number };
}

const ratio = (a: number, b: number): number => (b ? a / b : 0);
const round = (x: number, places = 4): number => Math.round(x * 10 ** places) / 10 ** places;

function stepViews(rows: FunnelRow[]): StepView[] {
  return STEPS.map((s, i) => {
    const reached = rows.filter((r) => timeOf(r, s) !== null);
    if (i === 0) return { id: s.id, label: s.label, reached: reached.length, share: rows.length ? 1 : 0, fromPrev: rows.length ? 1 : 0, medianHoursFromPrev: null };
    const prev = STEPS[i - 1];
    const hadPrev = rows.filter((r) => timeOf(r, prev) !== null);
    const both = hadPrev.filter((r) => timeOf(r, s) !== null);
    const gaps = both.map((r) => Math.max(0, (timeOf(r, s) as number) - (timeOf(r, prev) as number)) / 3_600_000);
    const med = median(gaps);
    return { id: s.id, label: s.label, reached: reached.length, share: round(ratio(reached.length, rows.length)), fromPrev: round(ratio(both.length, hadPrev.length)), medianHoursFromPrev: med === null ? null : round(med, 1) };
  });
}

/** The step where the largest share of the accounts that reached the step before it stopped. */
function topDropOf(steps: StepView[], rows: FunnelRow[]): FunnelReport['topDrop'] {
  let best: FunnelReport['topDrop'] = null;
  for (let i = 1; i < steps.length; i++) {
    const prev = STEPS[i - 1];
    const base = rows.filter((r) => timeOf(r, prev) !== null).length;
    if (!base) continue;
    const s = steps[i];
    if (!best || s.fromPrev < best.fromPrev) best = { id: s.id, label: s.label, fromPrev: s.fromPrev, lost: base - Math.round(s.fromPrev * base) };
  }
  return best;
}

function cohortsOf(rows: FunnelRow[]): CohortView[] {
  const byWeek = new Map<string, FunnelRow[]>();
  for (const r of rows) { const w = weekOf(r.signedUpAt); byWeek.set(w, [...(byWeek.get(w) ?? []), r]); }
  return [...byWeek.entries()].sort(([a], [b]) => (a < b ? 1 : -1)).map(([week, rs]) => ({
    week, signups: rs.length,
    reached: Object.fromEntries(STEPS.map((s) => [s.id, rs.filter((r) => timeOf(r, s) !== null).length])) as Record<StepId, number>,
    readOnly: rs.filter((r) => r.readOnlyAt).length,
  }));
}

function plansOf(rows: FunnelRow[], now: Date): FunnelReport['plans'] {
  const ended = rows.filter((r) => r.paidAt || now.getTime() - r.signedUpAt.getTime() >= TRIAL_DAYS * DAY_MS);
  const paid = ended.filter((r) => r.paidAt);
  const byPlan = [...PAID].map((plan) => {
    const n = paid.filter((r) => r.paidPlan === plan).length;
    return { plan, paid: n, rate: round(ratio(n, ended.length)) };
  });
  return { trialsEnded: ended.length, paid: paid.length, rate: round(ratio(paid.length, ended.length)), byPlan };
}

/** The dashboard's numbers for these accounts (already filtered by window and source). */
export function buildFunnel(rows: FunnelRow[], now: Date): FunnelReport {
  const steps = stepViews(rows);
  const ro = rows.filter((r) => r.readOnlyAt).length;
  return { total: rows.length, steps, topDrop: topDropOf(steps, rows), cohorts: cohortsOf(rows), plans: plansOf(rows, now), readOnly: { count: ro, share: round(ratio(ro, rows.length)) } };
}

export const VIAS = ['direct', 'referral', 'badge', 'guest_end'] as const;
export const isVia = (v: unknown): v is (typeof VIAS)[number] => typeof v === 'string' && (VIAS as readonly string[]).includes(v);
