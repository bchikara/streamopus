import mongoose from 'mongoose';
import { viewingAs } from '../startup/readOnlyGuard';
import { personalOfFilter, Workspace, type IWorkspace } from '../models/Workspace';
import { Edit, Export, Project, type IProject } from '../models/Project';
import User from '../models/User';
import { logger } from '../utils/logger';
import { can, docHome, scopeFilter, type OwnedDoc, type WorkspaceAction, type WorkspaceRole } from '../utils/workspaceRoles';
import { NOT_TRASHED } from '../utils/trashRules';
import { blockedByTwoStepRule } from './twoStep/enrolled';
import { currentOrigin } from '../middleware/requestOrigin';
import { guestRoleOn, guestWorkspaceRole } from './access/guestRole';
import type { GuestRole } from '../models/ShowGuest';

/**
 * The one place that answers "may this person do this to that?" for
 * everything a workspace owns: shows (and through them takes, edits and
 * exports), setups and brand kits. Controllers ask here instead of comparing
 * owner ids. The rules themselves are in utils/workspaceRoles.ts.
 *
 * Personal use is unchanged: a document without a workspace belongs to its
 * maker's personal workspace, where the maker is the owner, so the old
 * "it is mine" answer is still yes without a single extra read. Studio roles
 * (host, producer, guest; services/sessionAccess.ts) are separate and stay so.
 */

type Id = mongoose.Types.ObjectId;
const asId = (v: unknown): Id | null => (typeof v === 'string' || v instanceof mongoose.Types.ObjectId) && mongoose.Types.ObjectId.isValid(String(v)) ? new mongoose.Types.ObjectId(String(v)) : null;

export type WorkspaceLean = Pick<IWorkspace, 'name' | 'ownerId' | 'personalOf' | 'members' | 'createdAt' | 'settings'> & { _id: Id };

export const isPersonal = (ws: Pick<WorkspaceLean, 'personalOf'>): boolean => Boolean(ws.personalOf);

/** Someone's role in a workspace, or null. Membership only: to authorize the caller, use workspaceRole (team rules applied). */
export function roleIn(ws: Pick<WorkspaceLean, 'members' | 'ownerId'>, userId: string): WorkspaceRole | null {
  if (String(ws.ownerId) === String(userId)) return 'owner';
  return ws.members.find((m) => String(m.userId) === String(userId))?.role ?? null;
}

/** The person's own workspace, made on first use. A race between two first requests ends with the same one. */
export async function personalWorkspace(userId: string): Promise<WorkspaceLean> {
  const uid = asId(userId);
  if (!uid) throw new Error('Invalid user id');
  const found = await Workspace.findOne(personalOfFilter(uid)).lean<WorkspaceLean>();
  if (found) return found;
  const user = await User.findById(uid).select('name').lean<{ name?: string }>();
  const first = (user?.name ?? '').trim().split(/\s+/)[0];
  const name = first ? `${first.slice(0, 40)}'s workspace` : 'My workspace';
  const fields = { name, ownerId: uid, personalOf: uid, members: [{ userId: uid, role: 'owner' as const, joinedAt: new Date() }] };
  // Staff viewing as the person see the workspace it would be, unsaved; the person's own first use makes it.
  if (viewingAs()) return new Workspace(fields).toObject() as unknown as WorkspaceLean;
  try {
    const made = await Workspace.create(fields);
    return made.toObject() as unknown as WorkspaceLean;
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    const again = await Workspace.findOne(personalOfFilter(uid)).lean<WorkspaceLean>();
    if (!again) throw error;
    return again;
  }
}

export async function loadWorkspace(id: unknown): Promise<WorkspaceLean | null> {
  const wid = asId(id);
  return wid ? Workspace.findById(wid).lean<WorkspaceLean>() : null;
}

export interface WorkspaceContext { ws: WorkspaceLean; role: WorkspaceRole }

/** The workspace the app shows this person: the one they last picked while still a member, else their own. */
export async function currentWorkspace(userId: string): Promise<WorkspaceContext> {
  const user = await User.findById(asId(userId)).select('currentWorkspaceId').lean<{ currentWorkspaceId?: Id }>();
  if (user?.currentWorkspaceId) {
    const ws = await loadWorkspace(user.currentWorkspaceId);
    // "Require two-step for all members": without it the team's work stays closed (services/teamRules.ts).
    const role = ws ? await workspaceRole(ws, userId) : null;
    if (ws && role) return { ws, role };
  }
  const own = await personalWorkspace(userId);
  return { ws: own, role: 'owner' };
}

export interface WorkspaceScope extends WorkspaceContext {
  /** Filter for documents in this workspace (shows, setups, brand kits). */
  filter: Record<string, unknown>;
  /** Fields a new document gets: its maker and this workspace. */
  fields: { userId: Id; workspaceId: Id };
}

/** The current workspace as list and create endpoints use it. */
export async function workspaceScope(userId: string): Promise<WorkspaceScope> {
  const ctx = await currentWorkspace(userId);
  const filter = scopeFilter({ _id: ctx.ws._id, ownerId: ctx.ws.ownerId, personal: isPersonal(ctx.ws) });
  return { ...ctx, filter, fields: { userId: new mongoose.Types.ObjectId(userId), workspaceId: ctx.ws._id } };
}

/** The caller's role over one show, setup or brand kit, wherever it lives. */
export async function roleForDoc(userId: string, doc: OwnedDoc | null | undefined): Promise<WorkspaceRole | null> {
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) return null;
  const home = docHome(doc);
  if (home.kind === 'none') return null;
  if (home.kind === 'personal') {
    // Made before workspaces: the maker owns it; their teammates reach it through the maker's personal workspace.
    if (home.ownerId === String(userId)) return 'owner';
    const ws = await Workspace.findOne(personalOfFilter(asId(home.ownerId) as Id)).select('ownerId members personalOf settings.requireTwoStep').lean<WorkspaceLean>();
    return ws ? workspaceRole(ws, userId) : null;
  }
  const ws = await Workspace.findById(asId(home.id)).select('ownerId members personalOf settings.requireTwoStep').lean<WorkspaceLean>();
  return ws ? workspaceRole(ws, userId) : null;
}

/**
 * THE role check for acting in a workspace: the member's role, or none while
 * the workspace requires two-step sign-in and they have not turned it on
 * (services/teamRules.ts). Every authorization by workspace role goes through
 * here; `roleIn` alone is only for reading someone else's role (targets of a
 * change) and the small allow-list in services/workspaceMembers.ts.
 */
export async function workspaceRole(ws: Pick<WorkspaceLean, 'members' | 'ownerId' | 'personalOf' | 'settings'>, userId: string): Promise<WorkspaceRole | null> {
  const role = roleIn(ws, userId);
  return role && !(await blockedByTwoStepRule(ws, userId)) ? role : null;
}

export async function canOnDoc(userId: string, doc: OwnedDoc | null | undefined, action: WorkspaceAction): Promise<boolean> {
  return can(await roleForDoc(userId, doc), action);
}

type ProjectLean = Pick<IProject, 'userId' | 'workspaceId' | 'name'> & { _id: Id };
/** `guest`: the caller is not in the workspace, only a guest on this one show (models/ShowGuest.ts). */
export type ProjectAccess = { ok: true; project: ProjectLean; role: WorkspaceRole; guest?: GuestRole } | { ok: false; status: 403 | 404; message: string };

export const GUEST_NO_AI_MESSAGE = 'Guests on a show cannot use AI features. Ask whoever shared it to run this.';
export const GUEST_ONLY_MESSAGE = 'You were added to this show as a guest who can comment. Ask whoever shared it for edit access.';
export const VIEW_ONLY_MESSAGE = 'You can view and comment in this workspace, not change things. Ask an admin for Editor access.';

/**
 * May this person do `action` to this show? 404 when they cannot see it at
 * all (ids cannot be probed), 403 when they can see it but their role does
 * not allow the action.
 */
export async function projectAccess(userId: string, projectId: unknown, action: WorkspaceAction): Promise<ProjectAccess> {
  const pid = asId(projectId);
  const project = pid ? await Project.findById(pid).select('userId workspaceId name').lean<ProjectLean>() : null;
  const member = project ? await roleForDoc(userId, project) : null;
  // Not in the workspace: a guest on this one show acts with its guest role here, and only here (services/access/guests.ts).
  const guest = project && !member ? await guestRoleOn(userId, project._id) : null;
  const role = member ?? (guest ? guestWorkspaceRole(guest) : null);
  if (!project || !can(role, 'view') || !role) return { ok: false, status: 404, message: 'Show not found' };
  // An Ask Cue run (agent sign-in) never reads a show its person is only a guest on: the model would process it (guests get no AI).
  if (guest && currentOrigin()?.via === 'agent') return { ok: false, status: 403, message: GUEST_NO_AI_MESSAGE };
  if (!can(role, action)) return { ok: false, status: 403, message: guest ? GUEST_ONLY_MESSAGE : VIEW_ONLY_MESSAGE };
  return { ok: true, project, role, ...(guest ? { guest } : {}) };
}

export const GUEST_NOT_ALLOWED = 'Guests on a show cannot do this. Ask a member of the workspace.';

/**
 * projectAccess for things only workspace MEMBERS may do to a show (delete or
 * rename it, move takes between shows, read its history): a guest on the show
 * gets 403 (services/access/guests.ts).
 */
export async function memberProjectAccess(userId: string, projectId: unknown, action: WorkspaceAction): Promise<ProjectAccess> {
  const access = await projectAccess(userId, projectId, action);
  if (access.ok && access.guest) return { ok: false, status: 403, message: GUEST_NOT_ALLOWED };
  return access;
}

/** The yes/no form, for the many places that answer 404 either way. */
export async function canInProject(userId: string, projectId: unknown, action: WorkspaceAction): Promise<boolean> {
  try {
    return (await projectAccess(userId, projectId, action)).ok;
  } catch (error) {
    logger.error('Workspace access check failed', error as Error);
    return false;
  }
}

/** Ask about the whole workspace without a viewer: server work only (an export job reading sources already checked). */
export const ANY_VIEWER = Symbol('any-viewer');

/** Is this person a MEMBER of the show's workspace (not only a guest on the show)? */
export async function isShowMember(userId: string, projectId: unknown): Promise<boolean> {
  const pid = asId(projectId);
  const show = pid ? await Project.findById(pid).select('userId workspaceId').lean<ProjectLean>() : null;
  return Boolean(show && (await roleForDoc(userId, show)));
}

/**
 * The shows in the same workspace as this one (itself included), for the
 * editor's media bin and added sources: an edit may use any show of its
 * workspace, never another workspace's. Only for a MEMBER of that workspace:
 * a guest on the show (or anyone else) gets the show alone (security review
 * 2026-12-20: a guest must never reach the workspace's other shows).
 */
export async function sameWorkspaceShows(projectId: unknown, viewer: string | typeof ANY_VIEWER): Promise<Id[]> {
  const pid = asId(projectId);
  const show = pid ? await Project.findById(pid).select('userId workspaceId').lean<ProjectLean>() : null;
  if (!show) return pid ? [pid] : [];
  if (viewer !== ANY_VIEWER && !(await roleForDoc(viewer, show))) return [show._id];
  return (await Project.find(await homeFilter(show)).distinct('_id')) as Id[];
}

/** The filter for documents living where this one lives (its workspace, or its maker's personal one for old documents). */
export async function homeFilter(doc: OwnedDoc): Promise<Record<string, unknown>> {
  const home = docHome(doc);
  if (home.kind === 'workspace') {
    const ws = await Workspace.findById(asId(home.id)).select('ownerId personalOf').lean<WorkspaceLean>();
    return ws ? scopeFilter({ _id: ws._id, ownerId: ws.ownerId, personal: isPersonal(ws) }) : { workspaceId: asId(home.id) };
  }
  if (home.kind === 'personal') {
    const ws = await Workspace.findOne(personalOfFilter(asId(home.ownerId) as Id)).select('_id').lean<{ _id: Id }>();
    return ws ? scopeFilter({ _id: ws._id, ownerId: asId(home.ownerId), personal: true }) : { workspaceId: null, userId: asId(home.ownerId) };
  }
  return { _id: null };
}

/** Whether two documents live in the same workspace (a setup and the brand kit it uses). */
export async function sameHome(a: OwnedDoc, b: OwnedDoc | null): Promise<boolean> {
  if (!b) return false;
  const [ha, hb] = [docHome(a), docHome(b)];
  if (JSON.stringify(ha) === JSON.stringify(hb)) return true;
  const fa = JSON.stringify(await homeFilter(a));
  return fa === JSON.stringify(await homeFilter(b));
}

/** Every workspace this person is in, their own first (made if missing). */
export async function workspacesOf(userId: string): Promise<Array<WorkspaceContext>> {
  const own = await personalWorkspace(userId);
  const uid = asId(userId);
  const others = await Workspace.find({ 'members.userId': uid, _id: { $ne: own._id } }).sort({ createdAt: 1 }).lean<WorkspaceLean[]>();
  return [{ ws: own, role: 'owner' as WorkspaceRole }, ...others.map((ws) => ({ ws, role: roleIn(ws, userId) as WorkspaceRole })).filter((c) => c.role)];
}

/** What a request does to the thing it names: reading is 'view', anything else 'edit'. */
export const actionFor = (req: { method: string }): WorkspaceAction => (req.method === 'GET' || req.method === 'HEAD' ? 'view' : 'edit');

const validId = (v: unknown): v is string => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);

/**
 * An edit when the caller may do `action` in its show's workspace, else null.
 * Edits are shared with the show: an editor may change a teammate's edit.
 * `select` is a Mongoose projection; projectId is always loaded for the check.
 */
export async function editFor<T>(editId: unknown, userId: string, action: WorkspaceAction, select?: string): Promise<T | null> {
  if (!validId(editId) || !validId(userId)) return null;
  const row = await Edit.findOne({ _id: editId, ...NOT_TRASHED }).select(select ? `${select} projectId` : {}).lean<T & { projectId: Id }>();
  return row && (await canInProject(userId, row.projectId, action)) ? row : null;
}

/** An export when the caller may do `action` in its show's workspace, else null. */
export async function exportFor<T>(exportId: unknown, userId: string, action: WorkspaceAction, withDoc = false): Promise<T | null> {
  if (!validId(exportId) || !validId(userId)) return null;
  const row = await Export.findById(exportId).select(withDoc ? {} : '-doc').lean<T & { projectId: Id }>();
  return row && (await canInProject(userId, row.projectId, action)) ? row : null;
}
