import { Request, Response } from 'express';
import { logger } from '../utils/logger';
import { can } from '../utils/workspaceRoles';
import { currentWorkspace, isPersonal, workspacesOf, type WorkspaceLean } from '../services/workspaceAccess';
import {
  WorkspaceError, acceptInvite, changeRole, createTeam, inviteMember, leaveWorkspace, memberContext, membersOf, previewInvite,
  removeMember, renameWorkspace, revokeInvite, seatState, setWorkspaceSettings, switchWorkspace, transferOwnership,
} from '../services/workspaceMembers';
import { policyPage, updatePolicy } from '../services/meetingPolicyAdmin';
import { membersWithoutTwoStep, rulesOf } from '../services/teamRules';

/**
 * Team workspaces over REST: the list for the header switcher, switching,
 * making a team, its people (invite, withdraw, role, remove, leave, hand on)
 * and the invite link's page. Who may do what: utils/workspaceRoles.ts.
 */

const me = (req: Request): string => String(req.user?.userId);

/** Runs a handler; a WorkspaceError becomes its status and message, anything else a 500. */
function handle(what: string, fn: (req: Request, res: Response) => Promise<void>) {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error instanceof WorkspaceError) {
        res.status(error.status).json({ success: false, message: error.message, ...(error.code ? { code: error.code } : {}) });
        return;
      }
      logger.error(`Workspace: ${what} failed`, error as Error);
      res.status(500).json({ success: false, message: `Could not ${what}` });
    }
  };
}

const summary = (ws: WorkspaceLean, role: string, current: boolean) => ({
  id: String(ws._id), name: ws.name, personal: isPersonal(ws), role, members: ws.members.length, current,
});

/** GET /api/workspaces: every workspace you are in, and which one the app shows. */
export const listWorkspaces = handle('load your workspaces', async (req, res) => {
  const [all, cur] = await Promise.all([workspacesOf(me(req)), currentWorkspace(me(req))]);
  res.json({ success: true, current: String(cur.ws._id), workspaces: all.map((c) => summary(c.ws, c.role, String(c.ws._id) === String(cur.ws._id))) });
});

/** POST /api/workspaces {name}: a new team workspace, which becomes the current one. */
export const createWorkspace = handle('make the workspace', async (req, res) => {
  const ws = await createTeam(me(req), (req.body as { name?: unknown })?.name);
  res.status(201).json({ success: true, workspace: summary(ws, 'owner', true) });
});

/** POST /api/workspaces/:id/switch */
export const switchTo = handle('switch workspace', async (req, res) => {
  await switchWorkspace(req.params.id, me(req));
  res.json({ success: true });
});

/** PATCH /api/workspaces/:id {name} */
export const renameTo = handle('rename the workspace', async (req, res) => {
  const name = await renameWorkspace(req.params.id, me(req), (req.body as { name?: unknown })?.name);
  res.json({ success: true, name });
});

/** GET /api/workspaces/:id/members: people, waiting invites (owner and admins) and seats. */
export const listMembers = handle('load the members', async (req, res) => {
  const { ws, role } = await memberContext(req.params.id, me(req));
  const [people, seats] = await Promise.all([membersOf(ws, role), seatState(ws)]);
  res.json({
    success: true,
    workspace: summary(ws, role, true),
    you: { userId: me(req), role, canManage: can(role, 'members') },
    settings: rulesOf(ws),
    // Who has not turned on two-step sign-in yet, for owners and admins (the "Require two-step" rule).
    ...(can(role, 'members') ? { withoutTwoStep: await membersWithoutTwoStep(ws) } : {}),
    ...people,
    // Plan details are for the people who manage the team (billing-visible settings).
    seats: can(role, 'billing') ? seats : { used: seats.used, limit: seats.limit, enforced: seats.enforced },
  });
});

/** PATCH /api/workspaces/:id/settings {requireApproval?, requireTwoStep?, askAfterSocial?}: team rules, owners and admins. */
export const patchSettings = handle('change the team rules', async (req, res) => {
  res.json({ success: true, settings: await setWorkspaceSettings(req.params.id, me(req), req.body) });
});

/** GET /api/workspaces/:id/meeting-policy: the meeting rules in force (any member); the change history (owners and admins). */
export const getMeetingPolicy = handle('load the meeting rules', async (req, res) => {
  res.json({ success: true, ...(await policyPage(req.params.id, me(req))) });
});

/** PUT /api/workspaces/:id/meeting-policy {any rules}: owners and admins. A shorter retention starts the purge (`purging`). */
export const putMeetingPolicy = handle('change the meeting rules', async (req, res) => {
  res.json({ success: true, ...(await updatePolicy(req.params.id, me(req), req.body)) });
});

/** POST /api/workspaces/:id/invites {email, role} */
export const createInvite = handle('send the invite', async (req, res) => {
  const body = (req.body ?? {}) as { email?: unknown; role?: unknown };
  const made = await inviteMember(req.params.id, me(req), body.email, body.role);
  res.status(201).json({ success: true, ...made });
});

/** DELETE /api/workspaces/:id/invites/:inviteId: withdraw a waiting invite; its link stops working. */
export const deleteInvite = handle('withdraw the invite', async (req, res) => {
  await revokeInvite(req.params.id, me(req), req.params.inviteId);
  res.json({ success: true });
});

/** PATCH /api/workspaces/:id/members/:userId {role} */
export const patchMember = handle('change the role', async (req, res) => {
  await changeRole(req.params.id, me(req), req.params.userId, (req.body as { role?: unknown })?.role);
  res.json({ success: true });
});

/** DELETE /api/workspaces/:id/members/:userId: remove someone (or yourself: leave). */
export const deleteMember = handle('remove them', async (req, res) => {
  await removeMember(req.params.id, me(req), req.params.userId);
  res.json({ success: true });
});

/** POST /api/workspaces/:id/leave */
export const leave = handle('leave the workspace', async (req, res) => {
  await leaveWorkspace(req.params.id, me(req));
  res.json({ success: true });
});

/** POST /api/workspaces/:id/transfer {userId} */
export const transfer = handle('transfer ownership', async (req, res) => {
  const to = (req.body as { userId?: unknown })?.userId;
  if (typeof to !== 'string') { res.status(400).json({ success: false, message: 'Pick the new owner' }); return; }
  await transferOwnership(req.params.id, me(req), to);
  res.json({ success: true });
});

/** GET /api/workspaces/invites/:token: the invite page (workspace, who invited, for which address, still valid). */
export const getInvite = handle('open the invite', async (req, res) => {
  res.json({ success: true, invite: await previewInvite(req.params.token) });
});

/** POST /api/workspaces/invites/:token/accept */
export const postAccept = handle('join the workspace', async (req, res) => {
  res.json({ success: true, workspace: await acceptInvite(req.params.token, me(req)) });
});
