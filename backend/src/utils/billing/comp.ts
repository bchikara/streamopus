import { PLANS, type PlanId } from '../../config/plans';

/**
 * A plan given by staff without payment (User.comp, services/admin/plan.ts).
 * It lasts until `until` and never lowers anyone: the account gets the higher
 * of its paid (or stored) plan and the comp. Pure; read by services/usage.ts
 * planFor, so every limit follows it.
 */

export interface Comp { plan?: PlanId; until?: Date | null }

const rank = (p: PlanId | undefined): number => (p ? PLANS[p].price : 0);

/** The plan a comp gives right now, or null when there is none or it ran out. */
export function activeComp(comp: Comp | null | undefined, now = Date.now()): PlanId | null {
  if (!comp?.plan) return null;
  if (comp.until && new Date(comp.until).getTime() <= now) return null;
  return comp.plan;
}

/** The higher of the paid (or stored) plan and an active comp. */
export function withComp(effective: PlanId, comp: Comp | null | undefined, now = Date.now()): PlanId {
  const c = activeComp(comp, now);
  return c && rank(c) > rank(effective) ? c : effective;
}
