import mongoose from 'mongoose';
import { env } from '../../config/env';
import { Project } from '../../models/Project';
import { Workspace } from '../../models/Workspace';
import { PAID_PLAN_IDS, PLANS, type Plan } from '../../config/plans';
import { planFor } from '../usage';
import { isProCodec, PRO_CODECS, type Codec } from './codecs';

/**
 * Plan limit for the editing codecs, ProRes 422 and DNxHR (rec-pro-codecs; config/plans.ts proCodecs): Pro and
 * Business. Like the other limits it refuses only when USAGE_ENFORCE is on; the export sheet greys them out
 * with the plan that has them. The plan is the one that pays for the show: its workspace owner's, or for a show
 * made before workspaces its maker's (security review 2026-12-11: never the caller's or the edit author's, or a
 * Pro member of a Free workspace would get around it). A show that cannot be found is treated as Free.
 */

export interface ProCodecGate { allowed: boolean; why?: string; locked: Codec[] }

/** The cheapest plan with the editing codecs, for the one line that says where they are. */
function cheapestWithProCodecs(): Plan | null {
  // The cheapest plan that can be bought with them (the trial has them too but is not sold).
  return PAID_PLAN_IDS.map((id) => PLANS[id]).filter((p) => p.proCodecs).sort((a, b) => a.price - b.price)[0] ?? null;
}

export function proCodecGateFor(plan: Plan, enforced: boolean): ProCodecGate {
  if (!enforced || plan.proCodecs) return { allowed: true, locked: [] };
  const on = cheapestWithProCodecs();
  return { allowed: false, locked: [...PRO_CODECS], why: `ProRes and DNxHR exports are on the ${on?.name ?? 'Pro'} plan and up. This show is on ${plan.name}.` };
}

type Id = mongoose.Types.ObjectId;

/** The workspace owner when the show lives in a workspace, else the show's maker. */
export function payerOf(show: { userId?: Id | null; workspaceId?: Id | null } | null, ws: { ownerId?: Id | null } | null): string | null {
  if (!show) return null;
  if (show.workspaceId) return ws?.ownerId ? String(ws.ownerId) : null;
  return show.userId ? String(show.userId) : null;
}

/** The account that pays for a show (Project), or null when it cannot be told. */
export async function showPayerId(projectId: unknown): Promise<string | null> {
  if (!mongoose.Types.ObjectId.isValid(String(projectId))) return null;
  const show = await Project.findById(String(projectId)).select('userId workspaceId').lean<{ userId?: Id; workspaceId?: Id }>();
  const ws = show?.workspaceId ? await Workspace.findById(show.workspaceId).select('ownerId').lean<{ ownerId?: Id }>() : null;
  return payerOf(show, ws);
}

/** The gate for the show's payer (`projectId` of the edit). */
export async function proCodecGate(projectId: unknown): Promise<ProCodecGate> {
  if (!env.USAGE_ENFORCE) return { allowed: true, locked: [] };
  const payer = await showPayerId(projectId);
  return proCodecGateFor(payer ? await planFor(payer) : PLANS.free, true);
}

/** The reason an export of this show in `codec` is refused, or null. */
export async function refuseProCodec(projectId: unknown, codec: Codec | undefined): Promise<string | null> {
  if (!isProCodec(codec)) return null;
  const gate = await proCodecGate(projectId);
  return gate.allowed ? null : gate.why ?? 'This file type is not on your plan.';
}
