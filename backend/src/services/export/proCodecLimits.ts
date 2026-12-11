import { env } from '../../config/env';
import { PLANS, type Plan } from '../../config/plans';
import { planFor } from '../usage';
import { isProCodec, PRO_CODECS, type Codec } from './codecs';

/**
 * Plan limit for the editing codecs, ProRes 422 and DNxHR (rec-pro-codecs; config/plans.ts proCodecs): Pro and
 * Business. Like the other limits it refuses only when USAGE_ENFORCE is on; the export sheet greys them out
 * with the plan that has them. The plan is the edit owner's (a workspace's limits follow its owner).
 */

export interface ProCodecGate { allowed: boolean; why?: string; locked: Codec[] }

/** The cheapest plan with the editing codecs, for the one line that says where they are. */
function cheapestWithProCodecs(): Plan | null {
  return Object.values(PLANS).filter((p) => p.proCodecs).sort((a, b) => a.price - b.price)[0] ?? null;
}

export function proCodecGateFor(plan: Plan, enforced: boolean): ProCodecGate {
  if (!enforced || plan.proCodecs) return { allowed: true, locked: [] };
  const on = cheapestWithProCodecs();
  return { allowed: false, locked: [...PRO_CODECS], why: `ProRes and DNxHR exports are on the ${on?.name ?? 'Pro'} plan and up. You are on ${plan.name}.` };
}

export async function proCodecGate(ownerId: string): Promise<ProCodecGate> {
  if (!env.USAGE_ENFORCE) return { allowed: true, locked: [] };
  return proCodecGateFor(await planFor(ownerId), true);
}

/** The reason an export in `codec` is refused for this owner, or null. */
export async function refuseProCodec(ownerId: string, codec: Codec | undefined): Promise<string | null> {
  if (!isProCodec(codec)) return null;
  const gate = await proCodecGate(ownerId);
  return gate.allowed ? null : gate.why ?? 'This file type is not on your plan.';
}
