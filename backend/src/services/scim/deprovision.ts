import mongoose from 'mongoose';
import { ScimUser, type IScimUser } from '../../models/Scim';
import { SsoDomain } from '../../models/Sso';
import { TwoStepChallenge } from '../../models/TwoFactor';
import { Workspace } from '../../models/Workspace';
import User from '../../models/User';
import { emailDomain } from '../../utils/ssoRules';
import { seatVerdict } from '../../utils/workspaceRoles';
import { auditInWorkspace } from '../audit/auditLog';
import { endAllSignIns } from '../signInSession';
import { bumpTokenVersion } from '../tokenVersion';
import { dropMember, seatState } from '../workspaceMembers';
import { loadWorkspace, roleIn } from '../workspaceAccess';
import { ScimFault } from './errors';

/**
 * What SCIM's active=false and DELETE do to a person (adv-sso):
 *
 * - out of the workspace (the same removal as Team > Remove: their API keys,
 *   webhooks and publishing accounts stop being the team's);
 * - signed out everywhere: token version bumped (every access token stops at
 *   once), refresh families, remembered devices and waiting two-step
 *   sign-ins deleted;
 * - refused at every later sign-in (password, email link, Google, GitHub,
 *   SSO, a waiting two-step code) while this workspace still holds their
 *   email's verified domain (`scimBlocksSignIn`, services/twoStep/gate.ts).
 *
 * The workspace owner is never touched by SCIM (break-glass, like Require SSO).
 */

type Id = mongoose.Types.ObjectId;

const target = (userId: Id, name: string) => ({ kind: 'member' as const, id: String(userId), name: name || 'Someone' });

/** Ends every sign-in of the account now. */
export async function endSessionsOf(userId: Id): Promise<void> {
  await bumpTokenVersion(String(userId));
  await endAllSignIns(String(userId));
  await TwoStepChallenge.deleteMany({ userId });
}

/** Deactivates (or deletes, with `deleted`) a provisioned person. */
export async function deactivate(row: IScimUser, opts: { deleted?: boolean } = {}): Promise<void> {
  const ws = await loadWorkspace(row.workspaceId);
  if (!ws) throw new ScimFault(404, 'Resource not found');
  if (String(ws.ownerId) === String(row.userId)) throw new ScimFault(403, 'The workspace owner cannot be deactivated or deleted through SCIM.', 'mutability');
  const role = roleIn(ws, String(row.userId));
  const keepRole = role && role !== 'owner' ? role : row.role;
  const set = { active: false, role: keepRole, ...(opts.deleted ? { deletedAt: new Date() } : {}) };
  await ScimUser.updateOne({ _id: row._id }, { $set: set });
  if (role) await dropMember(ws, String(row.userId));
  await endSessionsOf(row.userId);
  const user = await User.findById(row.userId).select('name').lean<{ name?: string }>();
  auditInWorkspace(null, ws._id, opts.deleted ? 'scim.user_deleted' : 'scim.user_deactivated', target(row.userId, user?.name ?? ''), 'By your identity provider (SCIM); signed out everywhere');
}

/** Adds the person back with their role (seat permitting). */
export async function activate(row: IScimUser): Promise<void> {
  const ws = await loadWorkspace(row.workspaceId);
  if (!ws) throw new ScimFault(404, 'Resource not found');
  if (!roleIn(ws, String(row.userId))) {
    const seats = await seatState(ws);
    if (!seatVerdict(seats, seats.planName).ok) throw new ScimFault(409, 'The workspace has no free seats.', 'tooMany');
    await Workspace.updateOne({ _id: ws._id, 'members.userId': { $ne: row.userId } }, { $push: { members: { userId: row.userId, role: row.role, joinedAt: new Date() } } });
  }
  const was = row.active;
  await ScimUser.updateOne({ _id: row._id }, { $set: { active: true, deletedAt: null } });
  if (!was) {
    const user = await User.findById(row.userId).select('name').lean<{ name?: string }>();
    auditInWorkspace(null, ws._id, 'scim.user_reactivated', target(row.userId, user?.name ?? ''), `As ${row.role}, by your identity provider (SCIM)`);
  }
}

/**
 * Refused at sign-in: deactivated or deleted by a workspace whose verified
 * domains still include the account's email domain. Once the workspace lets
 * the domain go (or the person leaves the domain) the block ends.
 */
export async function scimBlocksSignIn(user: { _id: unknown; email?: string }): Promise<boolean> {
  const rows = await ScimUser.find({ userId: user._id, active: false }).select('workspaceId').lean<Array<{ workspaceId: Id }>>();
  if (!rows.length) return false;
  const domain = emailDomain(user.email);
  if (!domain) return false;
  return Boolean(await SsoDomain.exists({ workspaceId: { $in: rows.map((r) => r.workspaceId) }, domain, verifiedAt: { $type: 'date' } }));
}
