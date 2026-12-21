import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { logger } from '../utils/logger';
import { can } from '../utils/workspaceRoles';
import { AUDIT_ONLY_TYPES, parseActivityQuery } from '../utils/activityRules';
import { actorsOf, listActivity, workspaceIdOfDoc } from '../services/activity';
import { memberContext, WorkspaceError } from '../services/workspaceMembers';
import { loadWorkspace, memberProjectAccess, workspaceRole } from '../services/workspaceAccess';

/**
 * The activity log over REST. A workspace's log is for its members (anyone in
 * it may read it; addresses of pending invites only for owners and admins).
 * A show's history is for anyone who can see the show. The scope always
 * comes from the access check, never from the query.
 */

const me = (req: Request): string => String(req.user?.userId);

/** GET /api/workspaces/:id/activity?actor=&type=&from=&to=&before=&limit= */
export const getWorkspaceActivity = async (req: Request, res: Response): Promise<void> => {
  try {
    const { ws, role } = await memberContext(req.params.id, me(req));
    // Sign-ins, two-step, single sign-on and billing are for the audit log only (controllers/auditController.ts).
    const q = { ...parseActivityQuery(req.query as Record<string, unknown>), exclude: AUDIT_ONLY_TYPES };
    const [page, people] = await Promise.all([
      listActivity({ workspaceId: ws._id }, q, { userId: me(req), managesPeople: can(role, 'members') }),
      q.before ? Promise.resolve(null) : actorsOf(ws._id),
    ]);
    res.json({ success: true, ...page, ...(people ? { people } : {}) });
  } catch (error) {
    if (error instanceof WorkspaceError) { res.status(error.status).json({ success: false, message: error.message }); return; }
    logger.error('Workspace activity failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load the activity' });
  }
};

/** GET /api/projects/:id/activity?type=&before=&limit=: one show's history. */
export const getShowActivity = async (req: Request, res: Response): Promise<void> => {
  try {
    // The show's history names the workspace's members: members only, never a guest on the show.
    const access = await memberProjectAccess(me(req), req.params.id, 'view');
    if (!access.ok) { res.status(access.status).json({ success: false, message: access.message }); return; }
    const wsId = await workspaceIdOfDoc(access.project);
    const ws = wsId ? await loadWorkspace(wsId) : null;
    const manages = can(ws ? await workspaceRole(ws, me(req)) : access.role, 'members');
    // Sign-ins, two-step, single sign-on and billing are for the audit log only (controllers/auditController.ts).
    const q = { ...parseActivityQuery(req.query as Record<string, unknown>), exclude: AUDIT_ONLY_TYPES };
    const page = await listActivity({ projectId: access.project._id as mongoose.Types.ObjectId }, q, { userId: me(req), managesPeople: manages });
    res.json({ success: true, ...page });
  } catch (error) {
    logger.error('Show activity failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load the history' });
  }
};
