import mongoose from 'mongoose';
import { SsoDomain, SsoIdentity } from '../../models/Sso';
import { Workspace } from '../../models/Workspace';
import User, { type IUser } from '../../models/User';
import { emailDomain, ssoAccountDecision, type SsoRole } from '../../utils/ssoRules';
import { seatVerdict } from '../../utils/workspaceRoles';
import { findAccountByEmail } from '../accountLookup';
import { auditInWorkspace } from '../audit/auditLog';
import { seatState } from '../workspaceMembers';
import { loadWorkspace, roleIn } from '../workspaceAccess';
import { SsoError } from './errors';

/**
 * Which Cue account an SSO sign-in is, and just-in-time membership (adv-sso).
 * The account is found by the provider's (issuer, sub) once linked. Before
 * that, only an address on a domain THIS workspace verified may be linked to
 * an existing account or make a new one (utils/ssoRules.ts
 * ssoAccountDecision): an identity provider is trusted for its own verified
 * domains and nothing else, so it cannot take over someone else's account by
 * asserting their address.
 */

type Id = mongoose.Types.ObjectId;

export interface SsoProfile { issuer: string; sub: string; email: string; name: string; workspaceId: Id }

async function linkIdentity(p: SsoProfile, userId: Id): Promise<void> {
  try {
    await SsoIdentity.create({ issuer: p.issuer, sub: p.sub, userId, workspaceId: p.workspaceId, email: p.email, linkedAt: new Date(), lastAt: new Date() });
  } catch (e) {
    if ((e as { code?: number }).code !== 11000) throw e;
    // Two first sign-ins raced: the identity is linked once; it must be to this same account.
    const row = await SsoIdentity.findOne({ issuer: p.issuer, sub: p.sub }).select('userId').lean<{ userId: Id }>();
    if (!row || String(row.userId) !== String(userId)) throw new SsoError(409, 'This sign-in is linked to another account. Ask your workspace owner.', 'identity-taken');
  }
}

export async function accountForSso(p: SsoProfile): Promise<IUser> {
  // A link counts only for the workspace that made it: Google's issuer is shared, so another workspace's
  // Google connection must prove its own verified domain before it reaches the same account.
  const linked = await SsoIdentity.findOne({ issuer: p.issuer, sub: p.sub }).select('userId workspaceId').lean<{ userId: Id; workspaceId: Id }>();
  const byIdentity = linked && String(linked.workspaceId) === String(p.workspaceId) ? await User.findById(linked.userId) : null;
  const domain = emailDomain(p.email);
  const domainVerifiedHere = Boolean(domain && await SsoDomain.exists({ workspaceId: p.workspaceId, domain, verifiedAt: { $type: 'date' } }));
  const byEmail = byIdentity ? null : await findAccountByEmail(p.email, '+password +emailVerificationToken +emailVerificationExpires');
  const decision = ssoAccountDecision({
    byIdentity: byIdentity ? { provider: byIdentity.provider } : null,
    byEmail: byEmail ? { provider: byEmail.provider, emailVerified: byEmail.emailVerified } : null,
    domainVerifiedHere,
  });
  if (decision.action === 'refuse') throw new SsoError(decision.status, decision.message, 'account');
  if (decision.action === 'signin' && byIdentity) return byIdentity;
  if (decision.action === 'link' && byEmail) {
    if (decision.dropPassword) byEmail.password = undefined;
    byEmail.emailVerified = true;
    byEmail.emailVerificationToken = undefined;
    byEmail.emailVerificationExpires = undefined;
    await byEmail.save();
    await linkIdentity(p, byEmail._id as Id);
    return byEmail;
  }
  const user = await User.create({ name: p.name || p.email.split('@')[0], email: p.email, provider: 'local', emailVerified: true, onboarding: { startedAt: new Date() } });
  await linkIdentity(p, user._id as Id);
  return user;
}

/** Adds the person to the workspace with its default role when they are not in it (Slack's just-in-time members). */
export async function joinJustInTime(wsLite: { _id: Id }, user: IUser, role: SsoRole): Promise<void> {
  const ws = await loadWorkspace(wsLite._id);
  if (!ws || roleIn(ws, String(user._id))) return;
  const seats = await seatState(ws);
  const verdict = seatVerdict(seats, seats.planName);
  if (!verdict.ok) throw new SsoError(402, 'Your workspace has no free seats. Ask its owner to add one.', 'seats-full');
  const r = await Workspace.updateOne({ _id: ws._id, 'members.userId': { $ne: user._id } }, { $push: { members: { userId: user._id, role, joinedAt: new Date() } } });
  if (r.modifiedCount) auditInWorkspace(String(user._id), ws._id, 'member.joined', { kind: 'member', id: String(user._id), name: user.name || 'Someone' }, `Joined through single sign-on as ${role}`);
}
