import mongoose from 'mongoose';
import { isPersonal, loadWorkspace, roleIn } from '../workspaceAccess';
import { scopeFilter } from '../../utils/workspaceRoles';
import { canExport, type ExportScope } from '../../utils/contentExportRules';
import type { ExportPlanScope } from './types';

/**
 * What an export covers, decided again when it is built (a person may have
 * stopped owning the workspace since asking):
 * - 'mine': every show the person made, in any workspace, the posts they
 *   made, and their podcasts (Notion: members export their own pages);
 * - 'workspace': every show and post of that workspace, for its owner only.
 */
export async function planScopeOf(userId: string, scope: ExportScope, workspaceId: string | null): Promise<{ plan: ExportPlanScope; label: string } | null> {
  const uid = new mongoose.Types.ObjectId(userId);
  if (scope === 'mine') {
    return { plan: { scope, showFilter: { userId: uid }, postFilter: { userId: uid }, podcastsOf: userId }, label: 'everything you made' };
  }
  const ws = workspaceId ? await loadWorkspace(workspaceId) : null;
  if (!ws || !canExport('workspace', roleIn(ws, userId))) return null;
  return {
    plan: { scope, showFilter: scopeFilter({ _id: ws._id, ownerId: ws.ownerId, personal: isPersonal(ws) }), postFilter: { workspaceId: ws._id }, podcastsOf: null },
    label: `the workspace "${ws.name}"`,
  };
}
