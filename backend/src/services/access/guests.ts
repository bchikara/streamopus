import mongoose from 'mongoose';
import { Project } from '../../models/Project';
import { ShowGuest, MAX_GUESTS_PER_SHOW, GUEST_ROLES, type GuestRole } from '../../models/ShowGuest';
import { live } from './guestRole';
import User from '../../models/User';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import { isEmail, normEmail, seatVerdict, type WorkspaceRole } from '../../utils/workspaceRoles';
import { isPersonal, loadWorkspace, personalWorkspace, projectAccess, roleIn, workspaceRole, type WorkspaceLean } from '../workspaceAccess';
import { workspaceIdOfDoc, recordActivity } from '../activity';
import { notify } from '../notify';
import { sendEmail } from '../emailService';
import { showGuestEmail } from '../workspaceEmail';

/**
 * Guests on one show (models/ShowGuest.ts; Descript's project guests, Figma's
 * file-level invites, Google Drive's "Shared with me"). Owners and admins add
 * commenters and editors; editors may add commenters (no seat). An editor
 * guest takes a seat (services/workspaceMembers.ts seatState counts them;
 * docs/PRICING.md). services/workspaceAccess.ts projectAccess asks
 * `guestRoleOn` only when the caller is not a workspace member, so a guest
 * reaches exactly the shows they were added to and nothing else in the
 * workspace (lists stay scoped to the caller's own workspace). Guests never
 * use AI features (middleware/planGate.ts requireActive('ai')).
 */

type Id = mongoose.Types.ObjectId;
const oid = (v: string): Id => new mongoose.Types.ObjectId(v);
const MAX_DAYS = 365;

export class GuestError extends Error {
  constructor(public status: number, message: string, public code?: string) { super(message); }
}
function fail(status: number, message: string, code?: string): never { throw new GuestError(status, message, code); }

const isGuestRole = (v: unknown): v is GuestRole => typeof v === 'string' && (GUEST_ROLES as readonly string[]).includes(v);

interface ShowCtx { project: { _id: Id; name: string; userId?: Id; workspaceId?: Id }; ws: WorkspaceLean; role: WorkspaceRole }

/** The show and the caller's MEMBER role (guests manage nothing). */
async function showFor(actorId: string, projectId: unknown): Promise<ShowCtx> {
  const access = await projectAccess(actorId, projectId, 'view');
  if (!access.ok) return fail(404, 'Show not found');
  const wsId = await workspaceIdOfDoc(access.project);
  const ws = wsId ? await loadWorkspace(wsId) : null;
  const role = ws ? await workspaceRole(ws, actorId) : null;
  if (!ws || !role) return fail(403, 'Only members of this workspace can share it.');
  return { project: access.project as ShowCtx['project'], ws, role };
}

function mayGive(role: WorkspaceRole, guest: GuestRole): boolean {
  if (role === 'owner' || role === 'admin') return true;
  return role === 'editor' && guest === 'commenter';
}

export interface GuestRow { id: string; email: string; name: string | null; role: GuestRole; expiresAt: string | null; joined: boolean }

export async function listGuests(actorId: string, projectId: unknown): Promise<{ guests: GuestRow[]; can: { commenter: boolean; editor: boolean } }> {
  const c = await showFor(actorId, projectId);
  const rows = await ShowGuest.find({ projectId: c.project._id, ...live() }).sort({ createdAt: 1 }).lean<Array<{ _id: Id; email: string; userId?: Id; role: GuestRole; expiresAt?: Date }>>();
  const users = await User.find({ _id: { $in: rows.filter((r) => r.userId).map((r) => r.userId) } }).select('name').lean<Array<{ _id: Id; name?: string }>>();
  const names = new Map(users.map((u) => [String(u._id), u.name ?? null]));
  const manage = c.role === 'owner' || c.role === 'admin';
  return {
    guests: rows.map((r) => ({ id: String(r._id), email: manage || c.role === 'editor' ? r.email : '', name: r.userId ? names.get(String(r.userId)) ?? null : null, role: r.role, expiresAt: r.expiresAt ? r.expiresAt.toISOString() : null, joined: Boolean(r.userId) })),
    can: { commenter: mayGive(c.role, 'commenter'), editor: mayGive(c.role, 'editor') },
  };
}

function expiryOf(raw: unknown): Date | undefined {
  if (raw === undefined || raw === null || raw === '' || raw === 0) return undefined;
  const days = Number(raw);
  if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) return fail(400, `Pick an end between 1 and ${MAX_DAYS} days, or none.`);
  return new Date(Date.now() + days * 86_400_000);
}

/** Room for one more editor guest under the payer's plan (refused only with USAGE_ENFORCE, like members). */
async function seatCheck(ws: WorkspaceLean): Promise<void> {
  const { seatState } = await import('../workspaceMembers');
  const seats = await seatState(ws);
  const room = seatVerdict(seats, seats.planName);
  if (!room.ok) fail(room.status, room.message, 'SEATS_FULL');
}

async function tell(c: ShowCtx, actorId: string, email: string, role: GuestRole, existing: { _id: Id } | null): Promise<void> {
  const actor = await User.findById(actorId).select('name').lean<{ name?: string }>();
  const who = actor?.name || 'A teammate';
  const what = role === 'editor' ? 'You can comment and edit it.' : 'You can watch it and comment.';
  const path = `/dashboard/projects/${c.project._id}`;
  if (existing) {
    await notify(String(existing._id), 'show_shared', { title: `${who} shared ${c.project.name} with you`, body: `${what} You do not join their workspace.`, link: path, dedupeKey: `show_shared:${c.project._id}:${existing._id}:${role}` });
    return;
  }
  const link = `${env.FRONTEND_URL.split(',')[0].replace(/\/$/, '')}${path}`;
  try {
    await sendEmail({ kind: 'show_guest_invite', to: email, ...showGuestEmail({ inviter: who, show: c.project.name, role, link, email }) });
  } catch (error) {
    logger.warn('Show guest invite email failed', { projectId: String(c.project._id), error: (error as Error).message });
  }
}

/** POST: share the show with an address as commenter or editor (an existing guest's role and end are updated). */
export async function addGuest(actorId: string, projectId: unknown, body: { email?: unknown; role?: unknown; expiresInDays?: unknown }, opts: { quiet?: boolean } = {}): Promise<GuestRow> {
  const c = await showFor(actorId, projectId);
  if (!isEmail(body.email)) return fail(400, 'Enter an email address.');
  const role: GuestRole = isGuestRole(body.role) ? body.role : 'commenter';
  if (!mayGive(c.role, role)) return fail(403, role === 'editor' ? 'Only owners and admins can add editor guests (they use a seat).' : 'Viewers cannot share shows.');
  const email = normEmail(body.email);
  const existing = await User.findOne({ email }).select('_id').lean<{ _id: Id }>();
  if (existing && roleIn(c.ws, String(existing._id))) return fail(409, 'They are already in this workspace, so they can open it.');
  const before = await ShowGuest.findOne({ projectId: c.project._id, email }).select('role').lean<{ role: GuestRole }>();
  if (!before && await ShowGuest.countDocuments({ projectId: c.project._id }) >= MAX_GUESTS_PER_SHOW) return fail(409, `A show can have up to ${MAX_GUESTS_PER_SHOW} guests.`);
  if (role === 'editor' && before?.role !== 'editor') await seatCheck(c.ws);
  const expiresAt = expiryOf(body.expiresInDays);
  const row = await ShowGuest.findOneAndUpdate(
    { projectId: c.project._id, email },
    { $set: { role, workspaceId: c.ws._id, ...(expiresAt ? { expiresAt } : {}) }, ...(expiresAt ? {} : { $unset: { expiresAt: 1 } }), $setOnInsert: { invitedBy: oid(actorId), ...(existing ? { userId: existing._id } : {}) } },
    { upsert: true, new: true },
  );
  // quiet: an answered access request tells the person itself (requests.ts access_decision).
  if (!opts.quiet && (!before || before.role !== role)) await tell(c, actorId, email, role, existing);
  void recordActivity({ actorId, action: before ? 'guest.changed' : 'guest.added', target: { kind: 'show', id: c.project._id, name: c.project.name }, where: { projectId: c.project._id }, detail: `${email} as ${role}` });
  return { id: String(row._id), email, name: null, role, expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null, joined: Boolean(row.userId) };
}

/** DELETE: take a guest off the show (owners and admins; editors only commenters). */
export async function removeGuest(actorId: string, projectId: unknown, guestId: unknown): Promise<void> {
  const c = await showFor(actorId, projectId);
  const row = mongoose.Types.ObjectId.isValid(String(guestId)) ? await ShowGuest.findOne({ _id: guestId, projectId: c.project._id }).lean<{ _id: Id; email: string; role: GuestRole }>() : null;
  if (!row) return fail(404, 'That guest was not found.');
  if (!mayGive(c.role, row.role)) return fail(403, 'Only owners and admins can remove editor guests.');
  await ShowGuest.deleteOne({ _id: row._id });
  void recordActivity({ actorId, action: 'guest.removed', target: { kind: 'show', id: c.project._id, name: c.project.name }, where: { projectId: c.project._id }, detail: row.email });
}

export interface SharedShow { id: string; name: string; role: GuestRole; workspace: string; expiresAt: string | null }

/** "Shared with you": the shows this person is a guest on (never anything else of those workspaces). */
export async function sharedWithMe(userId: string): Promise<SharedShow[]> {
  const user = await User.findById(userId).select('email emailVerified').lean<{ email?: string; emailVerified?: boolean }>();
  const or: Array<Record<string, unknown>> = [{ userId: oid(userId) }];
  if (user?.email && user.emailVerified) or.push({ email: normEmail(user.email), userId: { $exists: false } });
  const rows = await ShowGuest.find({ $and: [{ $or: or }, live()] }).limit(200).lean<Array<{ projectId: Id; workspaceId: Id; role: GuestRole; expiresAt?: Date }>>();
  const shows = await Project.find({ _id: { $in: rows.map((r) => r.projectId) } }).select('name').lean<Array<{ _id: Id; name: string }>>();
  const own = await personalWorkspace(userId);
  const { Workspace } = await import('../../models/Workspace');
  const spaces = await Workspace.find({ _id: { $in: rows.map((r) => r.workspaceId) } }).select('name personalOf').lean<Array<{ _id: Id; name: string; personalOf?: Id }>>();
  const wsName = new Map(spaces.map((w) => [String(w._id), isPersonal(w) ? 'a personal workspace' : w.name]));
  const byId = new Map(shows.map((s) => [String(s._id), s.name]));
  return rows.filter((r) => byId.has(String(r.projectId)) && String(r.workspaceId) !== String(own._id))
    .map((r) => ({ id: String(r.projectId), name: byId.get(String(r.projectId)) ?? 'Show', role: r.role, workspace: wsName.get(String(r.workspaceId)) ?? '', expiresAt: r.expiresAt ? r.expiresAt.toISOString() : null }));
}

/** The show was deleted: its guests go with it. */
export async function dropGuestsOf(filter: { projectIds?: unknown[]; workspaceId?: unknown; userId?: unknown }): Promise<void> {
  if (filter.projectIds?.length) await ShowGuest.deleteMany({ projectId: { $in: filter.projectIds } });
  if (filter.workspaceId) await ShowGuest.deleteMany({ workspaceId: filter.workspaceId });
  if (filter.userId) await ShowGuest.deleteMany({ userId: filter.userId });
}
