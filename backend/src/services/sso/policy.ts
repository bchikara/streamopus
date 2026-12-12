import mongoose from 'mongoose';
import { SsoConnection, SsoDomain } from '../../models/Sso';
import { Workspace } from '../../models/Workspace';
import User from '../../models/User';
import RefreshToken from '../../models/RefreshToken';
import { SignInEvent, TwoStepChallenge } from '../../models/TwoFactor';
import { emailDomain, nonSsoAllowed, type NonSsoMethod } from '../../utils/ssoRules';
import { auditInWorkspace } from '../audit/auditLog';

/**
 * "Require SSO for this domain" (adv-sso). Asked by every sign-in that is not
 * SSO (services/twoStep/gate.ts finishSignIn: password, email link, Google,
 * GitHub): an address on a verified domain whose workspace requires SSO, with
 * SSO turned on, is refused, except the owner of that workspace using a
 * password or email link (break-glass). Refusals and break-glass sign-ins
 * go in that workspace's audit log.
 */

type Id = mongoose.Types.ObjectId;

export interface DomainRule { workspaceId: Id; ownerId: string; domain: string }

/** The SSO requirement for this address, or null (not required, or SSO is off). */
export async function ssoRequirementFor(email: string): Promise<DomainRule | null> {
  const domain = emailDomain(email);
  if (!domain) return null;
  const row = await SsoDomain.findOne({ domain, verifiedAt: { $type: 'date' }, requireSso: true }).select('workspaceId').lean<{ workspaceId: Id }>();
  if (!row) return null;
  const [conn, ws] = await Promise.all([
    SsoConnection.exists({ workspaceId: row.workspaceId, enabled: true }),
    Workspace.findById(row.workspaceId).select('ownerId').lean<{ ownerId: Id }>(),
  ]);
  return conn && ws ? { workspaceId: row.workspaceId, ownerId: String(ws.ownerId), domain } : null;
}

export type NonSsoVerdict = { ok: true } | { ok: false };

/** May this account finish a sign-in by this method? Writes the audit line for a refusal or a break-glass. */
export async function checkNonSsoSignIn(user: { _id: unknown; email: string }, method: NonSsoMethod): Promise<NonSsoVerdict> {
  const rule = await ssoRequirementFor(user.email);
  const v = nonSsoAllowed({ required: rule ? { ownerId: rule.ownerId } : null, userId: String(user._id), method });
  if (!rule) return { ok: true };
  if (!v.ok) {
    auditInWorkspace(String(user._id), rule.workspaceId, 'account.sign_in_refused', { kind: 'account', id: String(user._id), name: 'their account' }, `${method} sign-in refused: single sign-on is required for ${rule.domain}`);
    return { ok: false };
  }
  if (v.breakGlass) auditInWorkspace(String(user._id), rule.workspaceId, 'account.signed_in', { kind: 'account', id: String(user._id), name: 'their account' }, `Owner break-glass ${method} sign-in while single sign-on is required`);
  return { ok: true };
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Turning "Require SSO" on ends every sign-in of the domain's accounts that
 * did not come through SSO (their refresh tokens go; access tokens run out
 * within 15 minutes), except the owner's. Sign-ins are told apart by their
 * Recent sign-ins row (method).
 */
export async function endNonSsoSignIns(domain: string, ownerId: string): Promise<number> {
  const users = await User.find({ email: { $regex: `@${escape(domain)}$`, $options: 'i' }, _id: { $ne: new mongoose.Types.ObjectId(ownerId) } }).select('_id').limit(5000).lean<Array<{ _id: Id }>>();
  if (!users.length) return 0;
  const ids = users.map((u) => u._id);
  const ssoFamilies = await SignInEvent.distinct('family', { userId: { $in: ids }, method: 'sso' });
  const r = await RefreshToken.deleteMany({ userId: { $in: ids }, family: { $nin: ssoFamilies } });
  // A password, email-link or social sign-in still waiting for its two-step code must not finish either
  // (security review 2026-12-11); services/twoStep/gate.ts verifyChallenge also asks again.
  const waiting = await TwoStepChallenge.deleteMany({ userId: { $in: ids }, method: { $ne: 'sso' } });
  return (r.deletedCount ?? 0) + (waiting.deletedCount ?? 0);
}
