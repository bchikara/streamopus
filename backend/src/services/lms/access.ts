import mongoose from 'mongoose';
import { env } from '../../config/env';
import { PLANS } from '../../config/plans';
import { planFor } from '../usage';
import { showPayerId } from '../export/proCodecLimits';
import { planVerdict, type Verdict } from '../../utils/lmsRules';
import type { WorkspaceAction } from '../../utils/workspaceRoles';
import { exportSource, webinarSource, type LmsSource, type SourceResult } from './source';

/**
 * Who may do what with Export for LMS (adv-scorm-lms). A request names its
 * source as `export=<export id>` (an edit's export: anyone in the show's
 * workspace may view; making, revoking and deleting need edit rights) or
 * `webinar=<session id>` (the webinar's host only). Packages are reached
 * only through a source the caller can still reach, so leaving a workspace
 * or losing a role ends access to its packages too.
 */

export type SourceRef = { kind: 'export'; id: string } | { kind: 'webinar'; id: string };

const validId = (v: unknown): v is string => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);

export function readRef(q: Record<string, unknown>): SourceRef | null {
  if (validId(q.export)) return { kind: 'export', id: q.export };
  if (validId(q.webinar)) return { kind: 'webinar', id: q.webinar };
  return null;
}

export const resolveRef = (ref: SourceRef, userId: string, action: WorkspaceAction): Promise<SourceResult> =>
  (ref.kind === 'export' ? exportSource(ref.id, userId, action) : webinarSource(ref.id, userId));

/** The packages of one source. */
export const filterOf = (ref: SourceRef): Record<string, unknown> =>
  (ref.kind === 'export' ? { source: 'export', exportId: ref.id } : { source: 'webinar', sessionId: ref.id });

export interface PackageRefs { source: 'export' | 'webinar'; exportId?: unknown; sessionId?: unknown }

export const refOfPackage = (row: PackageRefs): SourceRef =>
  (row.source === 'export' ? { kind: 'export', id: String(row.exportId) } : { kind: 'webinar', id: String(row.sessionId) });

export const sourceOfPackage = (row: PackageRefs, userId: string, action: WorkspaceAction): Promise<SourceResult> => resolveRef(refOfPackage(row), userId, action);

/** Business plan of the show's payer (its workspace owner, or the maker of a personal show); a webinar without a show: its host. */
export async function planGate(source: LmsSource): Promise<Verdict> {
  if (!env.USAGE_ENFORCE) return { ok: true };
  const payer = (source.projectId ? await showPayerId(source.projectId) : null) ?? (source.kind === 'webinar' ? source.ownerId : null);
  const plan = payer ? await planFor(payer) : PLANS.free;
  return planVerdict(plan, true);
}
