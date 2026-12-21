/**
 * The admin console's trial funnel (backend GET /api/admin/funnel,
 * services/analytics/funnel.ts). Pure: types, number words and the CSV the
 * Export button saves. No React, no fetch, so the check can run it.
 */

export type StepId = 'signed_up' | 'verified' | 'content' | 'clip' | 'post' | 'invite' | 'agent' | 'day7' | 'paid';
export interface FunnelStep { id: StepId; label: string; reached: number; share: number; fromPrev: number; medianHoursFromPrev: number | null }
export interface FunnelCohort { week: string; signups: number; reached: Record<StepId, number>; readOnly: number }
export interface Funnel {
  total: number;
  steps: FunnelStep[];
  topDrop: { id: StepId; label: string; fromPrev: number; lost: number } | null;
  cohorts: FunnelCohort[];
  plans: { trialsEnded: number; paid: number; rate: number; byPlan: Array<{ plan: string; paid: number; rate: number }> };
  readOnly: { count: number; share: number };
  weeks: number;
  via: string | null;
  sources: Record<string, number>;
}

export const SOURCES: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'direct', label: 'Direct' }, { id: 'referral', label: 'Referral link' }, { id: 'badge', label: 'Made with Cue badge' }, { id: 'guest_end', label: 'Guest end screen' },
];
export const WINDOWS = [4, 12, 26] as const;

/** 0.4567 -> "46%"; under 1% but above 0 -> "<1%". */
export function pct(x: number): string {
  if (x > 0 && x < 0.005) return '<1%';
  return `${Math.round(x * 100)}%`;
}

/** Median gap between steps in plain words: minutes, hours, then days. */
export function gapWords(hours: number | null): string {
  if (hours === null) return 'not enough data';
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  if (hours < 48) return `${Math.round(hours)} h`;
  return `${(hours / 24).toFixed(1)} days`;
}

export const planName = (id: string): string => ({ creator: 'Creator', pro: 'Pro', business: 'Business' } as Record<string, string>)[id] ?? id;

const cell = (v: string | number): string => {
  const s = String(v);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** The cohort table as CSV: one line per sign-up week, a count and a share per step. */
export function funnelCsv(f: Funnel): string {
  const head = ['week_starting', 'signups', ...f.steps.slice(1).flatMap((s) => [`${s.id}`, `${s.id}_share`]), 'read_only'];
  const lines = f.cohorts.map((c) => [
    c.week, c.signups,
    ...f.steps.slice(1).flatMap((s) => [c.reached[s.id] ?? 0, c.signups ? ((c.reached[s.id] ?? 0) / c.signups).toFixed(3) : '0']),
    c.readOnly,
  ]);
  return [head, ...lines].map((l) => l.map(cell).join(',')).join('\n') + '\n';
}

export const csvName = (f: Funnel, today: string): string => `cue-trial-funnel-${f.weeks}w${f.via ? `-${f.via}` : ''}-${today}.csv`;
