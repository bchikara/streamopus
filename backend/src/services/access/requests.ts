import mongoose from 'mongoose';
import { AccessRequest, ACCESS_REQUEST_KEEP_MS } from '../../models/AccessRequest';
import { Project } from '../../models/Project';
import { ShareLink } from '../../models/ShareLink';
import User from '../../models/User';
import { GUEST_ROLES, type GuestRole } from '../../models/ShowGuest';
import { hashReviewToken } from '../../utils/reviewToken';
import { logger } from '../../utils/logger';
import { can } from '../../utils/workspaceRoles';
import { loadWorkspace, projectAccess, workspaceRole } from '../workspaceAccess';
import { workspaceIdOfDoc, recordActivity } from '../activity';
import { notify } from '../notify';
import { addGuest, GuestError } from './guests';

/**
 * "Request access" (Figma, Google Drive, VEED): a signed-in person who opens
 * a show they cannot see, or a review link that was turned off or ran out,
 * asks for access with an optional note. The show's workspace owners and
 * admins get an inbox line and an email (`access_request`), and answer with
 * a guest role on that one show (commenter or editor) or no; the asker hears
 * the answer (`access_decision`).
 *
 * Never a probe: asking about an id that does not exist, or a show already
 * asked about, answers the same "Request sent" (the only different answer is
 * for someone who can already open it). Limited per person
 * (accessRequestLimiter) and to 20 open requests per person.
 */

type Id = mongoose.Types.ObjectId;
const oid = (v: string): Id => new mongoose.Types.ObjectId(v);
const MAX_OPEN = 20;
const excerpt = (v: string) => (v.length > 140 ? `${v.slice(0, 137)}...` : v);

export class AccessError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
function fail(status: number, message: string): never { throw new AccessError(status, message); }

export type AskResult = { state: 'sent' } | { state: 'open'; projectId: string };

async function showOfToken(token: unknown): Promise<Id | null> {
  if (typeof token !== 'string' || token.length < 10 || token.length > 200) return null;
  const share = await ShareLink.findOne({ tokenHash: hashReviewToken(token) }).select('projectId').lean<{ projectId: Id }>();
  return share?.projectId ?? null;
}

async function asker(userId: string): Promise<{ name: string; email: string }> {
  const u = await User.findById(userId).select('name email emailVerified provider').lean<{ name?: string; email?: string; emailVerified?: boolean; provider?: string }>();
  if (!u?.email || !u.emailVerified || u.provider === 'guest' || /\.invalid$/i.test(u.email)) fail(403, 'Sign in with a verified email address to ask for access.');
  return { name: u.name || u.email, email: u.email };
}

/** POST {projectId | token, message?}: ask the show's owners and admins. */
export async function requestAccess(userId: string, body: { projectId?: unknown; token?: unknown; message?: unknown }): Promise<AskResult> {
  const who = await asker(userId);
  const via = body.token ? 'review_link' : 'show';
  const pid = via === 'show' ? (typeof body.projectId === 'string' && mongoose.Types.ObjectId.isValid(body.projectId) ? oid(body.projectId) : null) : await showOfToken(body.token);
  if (!pid) return { state: 'sent' };
  if ((await projectAccess(userId, pid, 'view')).ok) return { state: 'open', projectId: String(pid) };
  const show = await Project.findById(pid).select('name userId workspaceId').lean<{ _id: Id; name: string; userId?: Id; workspaceId?: Id }>();
  const wsId = show ? await workspaceIdOfDoc(show) : null;
  const ws = wsId ? await loadWorkspace(wsId) : null;
  if (!show || !ws) return { state: 'sent' };
  if (await AccessRequest.countDocuments({ userId: oid(userId), status: 'pending' }) >= MAX_OPEN) return { state: 'sent' };
  const message = typeof body.message === 'string' ? body.message.replace(/\s+/g, ' ').trim().slice(0, 500) : '';
  let row;
  try {
    row = await AccessRequest.create({ projectId: show._id, workspaceId: ws._id, userId: oid(userId), via, ...(message ? { message } : {}) });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return { state: 'sent' };
    throw error;
  }
  const admins = [String(ws.ownerId), ...ws.members.filter((m) => m.role === 'admin').map((m) => String(m.userId))];
  for (const id of new Set(admins)) {
    await notify(id, 'access_request', {
      title: `${who.name} (${who.email}) asks to see ${show.name}`, body: message ? excerpt(message) : undefined,
      link: `/dashboard/access/${row._id}`, dedupeKey: `access_request:${row._id}:${id}`,
    });
  }
  void recordActivity({ actorId: userId, actorName: who.name, action: 'access.requested', target: { kind: 'show', id: show._id, name: show.name }, where: { projectId: show._id } });
  return { state: 'sent' };
}

export interface RequestView { id: string; status: string; show: { id: string; name: string }; who: { name: string; email: string }; message: string; via: string; createdAt: string; role?: GuestRole }

/** A request the caller may answer: an owner or admin of the show's workspace, else 404. */
async function answerable(userId: string, id: unknown): Promise<{ row: InstanceType<typeof AccessRequest>; show: { _id: Id; name: string } }> {
  const row = mongoose.Types.ObjectId.isValid(String(id)) ? await AccessRequest.findById(id) : null;
  const ws = row ? await loadWorkspace(row.workspaceId) : null;
  const role = ws ? await workspaceRole(ws, userId) : null;
  if (!row || !can(role, 'members')) return fail(404, 'That request was not found.');
  const show = await Project.findById(row.projectId).select('name').lean<{ _id: Id; name: string }>();
  if (!show) return fail(404, 'That show was deleted.');
  return { row, show };
}

export async function viewRequest(userId: string, id: unknown): Promise<RequestView> {
  const { row, show } = await answerable(userId, id);
  const u = await User.findById(row.userId).select('name email').lean<{ name?: string; email?: string }>();
  return {
    id: String(row._id), status: row.status, show: { id: String(show._id), name: show.name }, who: { name: u?.name || 'Someone', email: u?.email ?? '' },
    message: row.message ?? '', via: row.via, createdAt: row.createdAt.toISOString(), ...(row.role ? { role: row.role } : {}),
  };
}

/** POST decision {decision: 'approve' | 'deny', role?: commenter | editor}. */
export async function decideRequest(userId: string, id: unknown, body: { decision?: unknown; role?: unknown }): Promise<RequestView> {
  const { row, show } = await answerable(userId, id);
  if (row.status !== 'pending') fail(409, 'This request was already answered.');
  const approve = body.decision === 'approve';
  if (!approve && body.decision !== 'deny') fail(400, 'Choose Let in or Say no.');
  const role: GuestRole = (GUEST_ROLES as readonly unknown[]).includes(body.role) ? body.role as GuestRole : 'commenter';
  const requester = await User.findById(row.userId).select('email').lean<{ email?: string }>();
  if (approve) {
    if (!requester?.email) fail(409, 'That account no longer exists.');
    try {
      await addGuest(userId, show._id, { email: requester.email, role }, { quiet: true });
    } catch (error) {
      if (error instanceof GuestError && error.status !== 409) throw new AccessError(error.status, error.message);
      if (!(error instanceof GuestError)) throw error;
    }
  }
  const done = await AccessRequest.findOneAndUpdate({ _id: row._id, status: 'pending' }, { $set: { status: approve ? 'approved' : 'denied', ...(approve ? { role } : {}), decidedBy: oid(userId), decidedAt: new Date(), purgeAt: new Date(Date.now() + ACCESS_REQUEST_KEEP_MS) } }, { new: true });
  if (!done) fail(409, 'This request was already answered.');
  const words = approve ? { title: `You can now open ${show.name}`, body: role === 'editor' ? 'As an editor guest: you can comment and edit this show.' : 'As a commenter: you can watch it and comment.' } : { title: `Your request to see ${show.name} was turned down`, body: undefined };
  await notify(String(row.userId), 'access_decision', { ...words, link: approve ? `/dashboard/projects/${show._id}` : '/dashboard', dedupeKey: `access_decision:${row._id}` });
  void recordActivity({ actorId: userId, action: approve ? 'access.approved' : 'access.denied', target: { kind: 'show', id: show._id, name: show.name }, where: { projectId: show._id }, ...(approve ? { detail: `as ${role}` } : {}) });
  return viewRequest(userId, row._id);
}

/** Open requests the caller may answer (owners and admins), newest first. */
export async function openRequests(userId: string, workspaceId: unknown): Promise<RequestView[]> {
  const ws = await loadWorkspace(workspaceId);
  const role = ws ? await workspaceRole(ws, userId) : null;
  if (!ws || !can(role, 'members')) return [];
  const rows = await AccessRequest.find({ workspaceId: ws._id, status: 'pending' }).sort({ createdAt: -1 }).limit(50).select('_id').lean<Array<{ _id: Id }>>();
  const out: RequestView[] = [];
  for (const r of rows) {
    try { out.push(await viewRequest(userId, r._id)); } catch (error) { logger.debug('Access request skipped', { error: (error as Error).message }); }
  }
  return out;
}

/** Account deletion: their requests go. Show deletion: requests about it go. */
export async function dropRequestsOf(filter: { userId?: unknown; projectIds?: unknown[]; workspaceId?: unknown }): Promise<void> {
  if (filter.userId) await AccessRequest.deleteMany({ userId: filter.userId });
  if (filter.projectIds?.length) await AccessRequest.deleteMany({ projectId: { $in: filter.projectIds } });
  if (filter.workspaceId) await AccessRequest.deleteMany({ workspaceId: filter.workspaceId });
}
