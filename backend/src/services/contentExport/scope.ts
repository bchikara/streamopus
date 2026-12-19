import mongoose from 'mongoose';
import { isPersonal, loadWorkspace, workspaceRole, workspacesOf } from '../workspaceAccess';
import { scopeFilter } from '../../utils/workspaceRoles';
import { canExport, type ExportScope } from '../../utils/contentExportRules';
import type { ExportPlanScope } from './types';

/**
 * What an export covers, decided again when it is built (a person may have
 * stopped owning the workspace since asking):
 * - 'mine': every show the person made in a workspace they are still in (or
 *   from before workspaces), the posts they
 *   made, and their podcasts (Notion: members export their own pages);
 * - 'workspace': every show and post of that workspace, for its owner only.
 */
export async function planScopeOf(userId: string, scope: ExportScope, workspaceId: string | null): Promise<{ plan: ExportPlanScope; label: string } | null> {
  const uid = new mongoose.Types.ObjectId(userId);
  if (scope === 'mine') {
    // Only where they still belong: a show made in a team they have left (or were removed from) stays the
    // team's and is not theirs to take (security review 2026-12-06). Shows from before workspaces have none.
    const wsIds = (await workspacesOf(userId)).map((c) => c.ws._id);
    const showFilter = { userId: uid, $or: [{ workspaceId: { $in: wsIds } }, { workspaceId: null }] };
    return { plan: { scope, showFilter, postFilter: { userId: uid, workspaceId: { $in: wsIds } }, podcastsOf: userId }, label: 'everything you made' };
  }
  const ws = workspaceId ? await loadWorkspace(workspaceId) : null;
  if (!ws || !canExport('workspace', await workspaceRole(ws, userId))) return null;
  return {
    plan: { scope, showFilter: scopeFilter({ _id: ws._id, ownerId: ws.ownerId, personal: isPersonal(ws) }), postFilter: { workspaceId: ws._id }, podcastsOf: null },
    label: `the workspace "${ws.name}"`,
  };
}
