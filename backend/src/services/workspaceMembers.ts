import mongoose from 'mongoose';
import { env } from '../config/env';
import { Workspace, WorkspaceInvite, type IWorkspaceInvite } from '../models/Workspace';
import User from '../models/User';
import { hashOneTimeToken, newOneTimeToken } from '../utils/oneTimeToken';
import { logger } from '../utils/logger';
import {
  acceptVerdict, canChangeMember, canLeave, canTransfer, inviteExpiry, inviteState, isAssignableRole, isEmail, normEmail,
  seatsUsed, seatVerdict, type SeatState, type WorkspaceRole,
} from '../utils/workspaceRoles';
import { isPersonal, loadWorkspace, personalWorkspace, roleIn, workspaceRole, type WorkspaceLean } from './workspaceAccess';
import { planFor } from './usage';
import { sendEmail } from './emailService';
import { workspaceInviteEmail } from './workspaceEmail';
import { recordActivity } from './activity';
import { disconnectMemberAccounts } from './social/accounts';
import { dropMemberDeveloper } from './developer/privacy';
import { TeamRuleError, setTeamRules, type TeamRules } from './teamRules';
import { recheckEditRooms } from './editRoom';
import { editorGuestSeats } from './access/guestRole';

/**
 * People in a workspace: invites by email (7-day link, withdrawable, taken
 * only by a signed-in account with that verified address), roles, removing
 * and leaving, handing ownership on, and the plan's seats. Every rule comes
 * from utils/workspaceRoles.ts; this file only reads and writes.
 */

type Id = mongoose.Types.ObjectId;
const oid = (v: string): Id => new mongoose.Types.ObjectId(v);

export class WorkspaceError extends Error {
  constructor(public status: number, message: string, public code?: string) { super(message); }
}

function fail(status: number, message: string, code?: string): never { throw new WorkspaceError(status, message, code); }

/** A member event for the activity log (services/activity.ts); fire and forget. */
async function logMember(ws: WorkspaceLean, actorId: string, action: 'member.invited' | 'member.joined' | 'member.removed' | 'member.left' | 'member.role_changed' | 'member.owner_changed', target: { id: string; name?: string }, detail?: string): Promise<void> {
  const name = target.name ?? (await User.findById(oid(target.id)).select('name').lean<{ name?: string }>())?.name ?? 'Someone';
  await recordActivity({ actorId, action, target: { kind: 'member', id: target.id, name }, where: { workspaceId: ws._id }, ...(detail ? { detail } : {}) });
}

/**
 * What a member shut out by "Require two-step for all members" may still do
 * in that workspace: leave it, and pick it in the switcher (which then shows
 * their own workspace until they turn two-step on). Nothing else.
 */
export type UnenrolledAllowed = 'leave' | 'switch';

/**
 * The workspace and the caller's role in it; 404 when they are not in it, 403
 * `two-step-required` when its rule shuts them out (services/workspaceAccess.ts
 * workspaceRole), except for the allow-listed action named in `allow`.
 */
export async function memberContext(workspaceId: string, userId: string, allow?: UnenrolledAllowed): Promise<{ ws: WorkspaceLean; role: WorkspaceRole }> {
  const ws = await loadWorkspace(workspaceId);
  const member = ws ? roleIn(ws, userId) : null;
  if (!ws || !member) return fail(404, 'Workspace not found');
  if (allow) return { ws, role: member };
  const role = await workspaceRole(ws, userId);
  if (!role) return fail(403, 'This workspace requires two-step sign-in. Turn it on in Settings > Sign-in & security.', 'two-step-required');
  return { ws, role };
}

const MAX_OWNED_TEAMS = 10;

export async function createTeam(userId: string, rawName: unknown): Promise<WorkspaceLean> {
  const name = typeof rawName === 'string' ? rawName.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
  if (!name) return fail(400, 'Give the workspace a name');
  await personalWorkspace(userId);
  const owned = await Workspace.countDocuments({ ownerId: oid(userId), personalOf: { $exists: false } });
  if (owned >= MAX_OWNED_TEAMS) return fail(409, `You can own up to ${MAX_OWNED_TEAMS} team workspaces.`);
  const made = await Workspace.create({ name, ownerId: oid(userId), members: [{ userId: oid(userId), role: 'owner', joinedAt: new Date() }] });
  await User.updateOne({ _id: oid(userId) }, { $set: { currentWorkspaceId: made._id } });
  return made.toObject() as unknown as WorkspaceLean;
}

export async function renameWorkspace(workspaceId: string, userId: string, rawName: unknown): Promise<string> {
  const { ws, role } = await memberContext(workspaceId, userId);
  if (role !== 'owner' && role !== 'admin') fail(403, 'Only the owner and admins can rename the workspace.');
  const name = typeof rawName === 'string' ? rawName.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
  if (!name) fail(400, 'Give the workspace a name');
  await Workspace.updateOne({ _id: ws._id }, { $set: { name } });
  return name;
}

/** Team rules (owners and admins): services/teamRules.ts. */
export async function setWorkspaceSettings(workspaceId: string, userId: string, body: unknown): Promise<TeamRules> {
  const { ws, role } = await memberContext(workspaceId, userId);
  try {
    return await setTeamRules(ws, role, userId, body);
  } catch (error) {
    if (error instanceof TeamRuleError) fail(error.status, error.message, error.code);
    throw error;
  }
}

/** Show this workspace from now on (header switcher). */
export async function switchWorkspace(workspaceId: string, userId: string): Promise<void> {
  const { ws } = await memberContext(workspaceId, userId, 'switch');
  await User.updateOne({ _id: oid(userId) }, { $set: { currentWorkspaceId: ws._id } });
}

// ---- Seats ---------------------------------------------------------------

const pendingFilter = (workspaceId: Id) => ({ workspaceId, acceptedAt: null, revokedAt: null, expiresAt: { $gt: new Date() } });

export async function seatState(ws: WorkspaceLean): Promise<SeatState & { planName: string; planId: string }> {
  const [plan, pending] = await Promise.all([planFor(String(ws.ownerId)), WorkspaceInvite.countDocuments(pendingFilter(ws._id))]);
  // An editor guest on one show takes a seat too (docs/PRICING.md; services/access/guests.ts).
  const guests = await editorGuestSeats(ws);
  return { used: seatsUsed(ws.members.length, pending) + guests, limit: plan.members, enforced: env.USAGE_ENFORCE, planName: plan.name, planId: plan.id };
}

// ---- Listing -------------------------------------------------------------

export interface MemberRow { userId: string; name: string; email: string; role: WorkspaceRole; joinedAt: string }
export interface InviteRow { id: string; email: string; role: WorkspaceRole; expiresAt: string; invitedBy: string }

export async function membersOf(ws: WorkspaceLean, callerRole: WorkspaceRole): Promise<{ members: MemberRow[]; invites: InviteRow[] }> {
  const users = await User.find({ _id: { $in: ws.members.map((m) => m.userId) } }).select('name email').lean<Array<{ _id: Id; name: string; email: string }>>();
  const byId = new Map(users.map((u) => [String(u._id), u]));
  const members = ws.members.map((m) => ({
    userId: String(m.userId), name: byId.get(String(m.userId))?.name ?? 'Someone', email: byId.get(String(m.userId))?.email ?? '',
    role: String(m.userId) === String(ws.ownerId) ? 'owner' as WorkspaceRole : m.role, joinedAt: new Date(m.joinedAt).toISOString(),
  }));
  // Pending invites (and their addresses) are for the people who manage the team.
  if (callerRole !== 'owner' && callerRole !== 'admin') return { members, invites: [] };
  const rows = await WorkspaceInvite.find(pendingFilter(ws._id)).sort({ createdAt: -1 }).lean<Array<IWorkspaceInvite & { _id: Id }>>();
  const inviters = await User.find({ _id: { $in: rows.map((r) => r.invitedBy) } }).select('name').lean<Array<{ _id: Id; name: string }>>();
  const inviter = new Map(inviters.map((u) => [String(u._id), u.name]));
  const invites = rows.map((r) => ({ id: String(r._id), email: r.email, role: r.role, expiresAt: r.expiresAt.toISOString(), invitedBy: inviter.get(String(r.invitedBy)) ?? '' }));
  return { members, invites };
}

// ---- Invites -------------------------------------------------------------

export const inviteLink = (token: string): string => `${env.FRONTEND_URL.split(',')[0].trim().replace(/\/$/, '')}/team-invite/${token}`;

/** Make the invite and email it. A new invite to the same address replaces the waiting one. Returns the link for "Copy link". */
export async function inviteMember(workspaceId: string, actorId: string, rawEmail: unknown, rawRole: unknown): Promise<{ invite: InviteRow; link: string; seatsFull: boolean }> {
  const { ws, role } = await memberContext(workspaceId, actorId);
  if (!isEmail(rawEmail)) return fail(400, 'Enter an email address');
  const nextRole = isAssignableRole(rawRole) ? rawRole : 'editor';
  const verdict = canChangeMember(role, null, nextRole);
  if (!verdict.ok) return fail(verdict.status, verdict.message);
  const email = normEmail(rawEmail);
  const existing = await User.findOne({ email }).select('_id').lean<{ _id: Id }>();
  if (existing && roleIn(ws, String(existing._id))) return fail(409, 'They are already in this workspace.');
  await WorkspaceInvite.updateMany({ ...pendingFilter(ws._id), email }, { $set: { revokedAt: new Date() } });
  const seats = await seatState(ws);
  const room = seatVerdict(seats, seats.planName);
  if (!room.ok) return fail(room.status, room.message, 'SEATS_FULL');
  const { token, hash } = newOneTimeToken();
  const row = await WorkspaceInvite.create({ workspaceId: ws._id, email, role: nextRole, tokenHash: hash, invitedBy: oid(actorId), expiresAt: inviteExpiry(Date.now()) });
  const actor = await User.findById(oid(actorId)).select('name').lean<{ name?: string }>();
  const link = inviteLink(token);
  const mail = workspaceInviteEmail({ inviter: actor?.name || 'A teammate', workspace: ws.name, role: nextRole, link, email });
  try {
    await sendEmail({ kind: 'workspace_invite', to: email, ...mail });
  } catch (error) {
    // The invite stands; the person who sent it can copy the link instead.
    logger.warn('Workspace invite email failed', { workspaceId: String(ws._id), error: (error as Error).message });
  }
  void logMember(ws, actorId, 'member.invited', { id: String(row._id), name: email }, `as ${nextRole}`);
  return { invite: { id: String(row._id), email, role: nextRole, expiresAt: row.expiresAt.toISOString(), invitedBy: actor?.name ?? '' }, link, seatsFull: room.full };
}

export async function revokeInvite(workspaceId: string, actorId: string, inviteId: string): Promise<void> {
  const { ws, role } = await memberContext(workspaceId, actorId);
  if (!mongoose.Types.ObjectId.isValid(inviteId)) fail(404, 'Invite not found');
  const invite = await WorkspaceInvite.findOne({ _id: oid(inviteId), workspaceId: ws._id }).lean<IWorkspaceInvite>();
  if (!invite) return fail(404, 'Invite not found');
  const verdict = canChangeMember(role, null, invite.role);
  if (!verdict.ok) fail(verdict.status, verdict.message);
  await WorkspaceInvite.updateOne({ _id: invite._id, acceptedAt: null }, { $set: { revokedAt: new Date() } });
}

async function inviteByToken(token: unknown): Promise<(IWorkspaceInvite & { _id: Id }) | null> {
  if (typeof token !== 'string' || !/^[\w-]{20,100}$/.test(token)) return null;
  return WorkspaceInvite.findOne({ tokenHash: hashOneTimeToken(token) }).lean<IWorkspaceInvite & { _id: Id }>();
}

/** What the invite page shows before joining. */
export async function previewInvite(token: unknown): Promise<{ workspace: string; inviter: string; email: string; role: WorkspaceRole; state: string }> {
  const invite = await inviteByToken(token);
  const ws = invite ? await loadWorkspace(invite.workspaceId) : null;
  if (!invite || !ws) return fail(404, 'This invite link is not valid.');
  const inviter = await User.findById(invite.invitedBy).select('name').lean<{ name?: string }>();
  return { workspace: ws.name, inviter: inviter?.name ?? 'A teammate', email: invite.email, role: invite.role, state: inviteState(invite, Date.now()) };
}

/** Join with the invite: the signed-in account's verified address must be the invited one. */
export async function acceptInvite(token: unknown, userId: string): Promise<{ workspaceId: string; name: string }> {
  const invite = await inviteByToken(token);
  if (!invite) return fail(404, 'This invite link is not valid.');
  const user = await User.findById(oid(userId)).select('email emailVerified provider').lean<{ email: string; emailVerified: boolean; provider: string }>();
  if (!user || user.provider === 'guest') return fail(403, 'Sign in with your Cue account to join.');
  const verdict = acceptVerdict(invite, user, Date.now());
  if (!verdict.ok) return fail(verdict.status, verdict.message, verdict.reason);
  // Used once: only the request that flips acceptedAt adds the member.
  const taken = await WorkspaceInvite.findOneAndUpdate({ _id: invite._id, acceptedAt: null, revokedAt: null }, { $set: { acceptedAt: new Date(), acceptedBy: oid(userId) } });
  if (!taken) return fail(410, 'This invite was already used.');
  await Workspace.updateOne({ _id: invite.workspaceId, 'members.userId': { $ne: oid(userId) } }, { $push: { members: { userId: oid(userId), role: invite.role, joinedAt: new Date() } } });
  await User.updateOne({ _id: oid(userId) }, { $set: { currentWorkspaceId: invite.workspaceId } });
  const ws = await loadWorkspace(invite.workspaceId);
  if (ws) void logMember(ws, userId, 'member.joined', { id: userId }, `as ${invite.role}`);
  return { workspaceId: String(invite.workspaceId), name: ws?.name ?? 'Workspace' };
}

// ---- Members -------------------------------------------------------------

export async function changeRole(workspaceId: string, actorId: string, targetId: string, rawRole: unknown): Promise<void> {
  const { ws, role } = await memberContext(workspaceId, actorId);
  const target = roleIn(ws, targetId);
  if (!target) fail(404, 'They are not in this workspace.');
  const next = isAssignableRole(rawRole) ? rawRole : null;
  if (!next) fail(400, 'Pick Admin, Editor or Viewer.');
  const verdict = canChangeMember(role, target, next);
  if (!verdict.ok) fail(verdict.status, verdict.message);
  await Workspace.updateOne({ _id: ws._id, 'members.userId': oid(targetId) }, { $set: { 'members.$.role': next } });
  // An open editor of theirs learns at once whether they may still change it (services/editRoom.ts).
  void recheckEditRooms(targetId);
  void logMember(ws, actorId, 'member.role_changed', { id: targetId }, `${target} to ${next}`);
}

export async function dropMember(ws: WorkspaceLean, userId: string): Promise<void> {
  await Workspace.updateOne({ _id: ws._id }, { $pull: { members: { userId: oid(userId) } } });
  await User.updateOne({ _id: oid(userId), currentWorkspaceId: ws._id }, { $unset: { currentWorkspaceId: 1 } });
  // Their own YouTube, TikTok, Instagram and Facebook accounts stop being the team's (tokens revoked).
  void disconnectMemberAccounts(ws._id, userId).catch(() => undefined);
  // Their API keys stop now and their webhook endpoints are turned off (services/developer/privacy.ts).
  await dropMemberDeveloper(ws._id, userId);
  // Out of every edit room of this workspace now, not at their next presence message.
  void recheckEditRooms(userId);
}

export async function removeMember(workspaceId: string, actorId: string, targetId: string): Promise<void> {
  if (String(actorId) === String(targetId)) return leaveWorkspace(workspaceId, actorId);
  const { ws, role } = await memberContext(workspaceId, actorId);
  const target = roleIn(ws, targetId);
  if (!target) return fail(404, 'They are not in this workspace.');
  const verdict = canChangeMember(role, target, null);
  if (!verdict.ok) fail(verdict.status, verdict.message);
  await dropMember(ws, targetId);
  void logMember(ws, actorId, 'member.removed', { id: targetId });
}

export async function leaveWorkspace(workspaceId: string, userId: string): Promise<void> {
  const { ws, role } = await memberContext(workspaceId, userId, 'leave');
  const verdict = canLeave(role, isPersonal(ws));
  if (!verdict.ok) fail(verdict.status, verdict.message);
  await dropMember(ws, userId);
  void logMember(ws, userId, 'member.left', { id: userId });
}

/** Hand the workspace to a member; the old owner stays on as an admin. */
export async function transferOwnership(workspaceId: string, actorId: string, targetId: string): Promise<void> {
  const { ws, role } = await memberContext(workspaceId, actorId);
  const verdict = canTransfer(role, roleIn(ws, targetId), isPersonal(ws));
  if (!verdict.ok) fail(verdict.status, verdict.message);
  const members = ws.members.map((m) => {
    if (String(m.userId) === String(targetId)) return { ...m, role: 'owner' as WorkspaceRole };
    if (String(m.userId) === String(actorId)) return { ...m, role: 'admin' as WorkspaceRole };
    return m;
  });
  // Only if nobody changed it in between: the owner is still the caller.
  const done = await Workspace.updateOne({ _id: ws._id, ownerId: oid(actorId) }, { $set: { ownerId: oid(targetId), members } });
  if (done.modifiedCount !== 1) fail(409, 'The workspace changed meanwhile. Try again.');
  void logMember(ws, actorId, 'member.owner_changed', { id: targetId });
}
