import mongoose from 'mongoose';
import { SsoConnection, SsoDomain } from '../../models/Sso';
import { Workspace } from '../../models/Workspace';
import User from '../../models/User';
import RefreshToken from '../../models/RefreshToken';
import { SignInEvent, TwoStepChallenge } from '../../models/TwoFactor';
import { emailDomain, nonSsoAllowed, type NonSsoMethod } from '../../utils/ssoRules';
import { auditInWorkspace } from '../audit/auditLog';
import { logger } from '../../utils/logger';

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

/** Accounts per pass of the Require SSO sweep. Checks lower it (setSweepBatchForChecks) to cover paging. */
let sweepBatch = 500;
/** Checks only: a smaller sweep batch, so paging is covered without seeding thousands of accounts. */
export function setSweepBatchForChecks(n: number): void { sweepBatch = Math.max(1, Math.floor(n)); }

/** Ends the non-SSO sign-ins (refresh families and waiting two-step sign-ins) of these accounts. */
async function endNonSsoFor(ids: Id[]): Promise<number> {
  const ssoFamilies = await SignInEvent.distinct('family', { userId: { $in: ids }, method: 'sso' });
  const r = await RefreshToken.deleteMany({ userId: { $in: ids }, sso: { $ne: true }, family: { $nin: ssoFamilies } });
  // A password, email-link or social sign-in still waiting for its two-step code must not finish either
  // (security review 2026-12-11); services/twoStep/gate.ts verifyChallenge also asks again.
  const waiting = await TwoStepChallenge.deleteMany({ userId: { $in: ids }, method: { $ne: 'sso' } });
  return (r.deletedCount ?? 0) + (waiting.deletedCount ?? 0);
}

/**
 * Turning "Require SSO" on ends every sign-in of the domain's accounts that
 * did not come through SSO (their refresh tokens go; access tokens run out
 * within 15 minutes), except the owner's. Sign-ins are told apart by the
 * refresh token's `sso` mark or their Recent sign-ins row (method). Every
 * account is visited, in _id order, a batch at a time (no cap: a cap would
 * leave the rest signed in, security review 2026-12-12). refreshAllowed
 * refuses any family this misses.
 */
export async function endNonSsoSignIns(domain: string, ownerId: string): Promise<number> {
  const owner = new mongoose.Types.ObjectId(ownerId);
  const email = { $regex: `@${escape(domain)}$`, $options: 'i' };
  let ended = 0;
  let after: Id | null = null;
  for (;;) {
    const idFilter: Record<string, Id> = after ? { $ne: owner, $gt: after } : { $ne: owner };
    const users = await User.find({ email, _id: idFilter }).sort({ _id: 1 }).select('_id').limit(sweepBatch).lean<Array<{ _id: Id }>>();
    if (!users.length) return ended;
    ended += await endNonSsoFor(users.map((u) => u._id));
    if (users.length < sweepBatch) return ended;
    after = users[users.length - 1]._id;
  }
}

/** Domains seen recently with no SSO requirement: a refresh skips the lookup for them. Only "not required" is kept. */
const NOT_REQUIRED_MS = 30_000;
const NOT_REQUIRED_MAX = 10_000;
const notRequired = new Map<string, number>();

/** A requirement changed on this process (services/sso/admin.ts): forget the "not required" answers. */
export function forgetSsoRequirements(): void { notRequired.clear(); }

/** ssoRequirementFor for hot paths (refresh, API keys): a recent "not required" answer for the domain is reused. */
export async function cachedSsoRequirement(email: string): Promise<DomainRule | null> {
  const domain = emailDomain(email);
  if (!domain) return null;
  const seen = notRequired.get(domain);
  if (seen && Date.now() - seen < NOT_REQUIRED_MS) return null;
  const rule = await ssoRequirementFor(email);
  if (rule) notRequired.delete(domain);
  else {
    if (notRequired.size >= NOT_REQUIRED_MAX) notRequired.clear();
    notRequired.set(domain, Date.now());
  }
  return rule;
}

/**
 * Asked at every refresh (services/signInSession.ts), behind the sweep above:
 * a sign-in on a domain that requires SSO renews only if it came through SSO
 * or is the workspace owner's (break-glass). False means the caller ends the
 * family. Families from before the `sso` mark are looked up in Recent sign-ins.
 */
export async function refreshAllowed(user: { _id: unknown; email: string }, token: { family: string; sso?: boolean }): Promise<boolean> {
  if (token.sso === true) return true;
  const rule = await cachedSsoRequirement(user.email);
  if (!rule || rule.ownerId === String(user._id)) return true;
  if (await SignInEvent.exists({ userId: user._id, family: token.family, method: 'sso' })) return true;
  logger.warn('Refresh refused: single sign-on is required for this domain', { userId: String(user._id) });
  auditInWorkspace(String(user._id), rule.workspaceId, 'account.sign_in_refused', { kind: 'account', id: String(user._id), name: 'their account' }, `Sign-in ended at refresh: single sign-on is required for ${rule.domain}`);
  return false;
}
