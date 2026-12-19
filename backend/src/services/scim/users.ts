import mongoose from 'mongoose';
import { ScimUser, type IScimUser, type ScimRole } from '../../models/Scim';
import { SsoConnection, SsoDomain } from '../../models/Sso';
import User, { type IUser } from '../../models/User';
import { SCHEMA, readFilter, readPage, readUserBody, readUserPatch, SCIM_GROUPS, type UserFields } from '../../utils/scimRules';
import { emailDomain } from '../../utils/ssoRules';
import { isOneMailbox } from '../../utils/authRules';
import { seatVerdict } from '../../utils/workspaceRoles';
import { seatState } from '../workspaceMembers';
import { findAccountByEmail } from '../accountLookup';
import { auditInWorkspace } from '../audit/auditLog';
import { loadWorkspace, roleIn } from '../workspaceAccess';
import { activate, deactivate } from './deprovision';
import { ScimFault } from './errors';
import { scimBaseUrl, type ScimCtx } from './tokens';

/**
 * /scim/v2/Users (adv-sso). A token reaches only people whose email is on a
 * domain its workspace has verified NOW: everyone else is "not found", and a
 * create for another domain is refused. The SCIM id is the ScimUser row's id.
 * userName is the work email and cannot be changed through SCIM (that would
 * move an account to another address). The workspace owner can be read but
 * never deactivated, deleted or given another role.
 */

type Id = mongoose.Types.ObjectId;
const MAX_SCAN = 10_000;

const notFound = (): never => { throw new ScimFault(404, 'Resource not found'); };

export async function verifiedDomains(workspaceId: Id): Promise<Set<string>> {
  const rows = await SsoDomain.find({ workspaceId, verifiedAt: { $type: 'date' } }).select('domain').lean<Array<{ domain: string }>>();
  return new Set(rows.map((r) => r.domain));
}

const inDomains = (email: string | undefined, domains: Set<string>): boolean => { const d = emailDomain(email); return Boolean(d && domains.has(d)); };

export function userResource(row: IScimUser, user: Pick<IUser, 'email' | 'name'>) {
  const id = String(row._id);
  const display = user.name || [row.givenName, row.familyName].filter(Boolean).join(' ');
  const group = SCIM_GROUPS.find((g) => g.role === row.role);
  return {
    schemas: [SCHEMA.user], id, ...(row.externalId ? { externalId: row.externalId } : {}), userName: user.email,
    name: { givenName: row.givenName ?? '', familyName: row.familyName ?? '', formatted: display },
    displayName: display, emails: [{ value: user.email, type: 'work', primary: true }], active: row.active,
    ...(row.roleFromGroup && group ? { groups: [{ value: group.id, display: group.displayName }] } : {}),
    meta: { resourceType: 'User', created: row.createdAt.toISOString(), lastModified: row.updatedAt.toISOString(), location: `${scimBaseUrl()}/Users/${id}` },
  };
}

/** The row and account behind a SCIM id, only while its email is on a verified domain of this workspace. */
export async function rowOf(ctx: ScimCtx, id: string, domains?: Set<string>): Promise<{ row: IScimUser; user: IUser }> {
  if (!mongoose.Types.ObjectId.isValid(id)) return notFound();
  const row = await ScimUser.findOne({ _id: id, workspaceId: ctx.workspaceId, deletedAt: null });
  const user = row ? await User.findById(row.userId) : null;
  if (!row || !user || !inDomains(user.email, domains ?? await verifiedDomains(ctx.workspaceId))) return notFound();
  return { row, user };
}

export async function listUsers(ctx: ScimCtx, q: Record<string, unknown>) {
  const filter = readFilter(q.filter, ['userName', 'externalId']);
  if (filter === 'invalid') throw new ScimFault(400, 'Only "userName eq" and "externalId eq" filters are supported.', 'invalidFilter');
  const { start, count } = readPage(q);
  const domains = await verifiedDomains(ctx.workspaceId);
  const base: Record<string, unknown> = { workspaceId: ctx.workspaceId, deletedAt: null };
  if (filter?.attr === 'externalId') base.externalId = filter.value;
  if (filter?.attr === 'userName') {
    const u = inDomains(filter.value.toLowerCase(), domains) ? await findAccountByEmail(filter.value.toLowerCase()) : null;
    base.userId = u?._id ?? new mongoose.Types.ObjectId();
  }
  const rows = await ScimUser.find(base).sort({ _id: 1 }).limit(MAX_SCAN);
  const users = await User.find({ _id: { $in: rows.map((r) => r.userId) } }).select('email name').lean<Array<{ _id: Id; email: string; name: string }>>();
  const byId = new Map(users.map((u) => [String(u._id), u]));
  const visible = rows.filter((r) => inDomains(byId.get(String(r.userId))?.email, domains));
  const page = visible.slice(start - 1, start - 1 + count);
  return {
    schemas: [SCHEMA.list], totalResults: visible.length, startIndex: start, itemsPerPage: page.length,
    Resources: page.map((r) => userResource(r, byId.get(String(r.userId)) as { email: string; name: string })),
  };
}

async function defaultRole(workspaceId: Id): Promise<ScimRole> {
  const c = await SsoConnection.findOne({ workspaceId }).select('defaultRole').lean<{ defaultRole?: ScimRole }>();
  return c?.defaultRole ?? 'viewer';
}

/** The Cue account for a new address on a verified domain: found (an unverified one loses its password, as with SSO) or made. */
async function accountFor(email: string, f: UserFields): Promise<IUser> {
  const existing = await findAccountByEmail(email, '+password +emailVerificationToken +emailVerificationExpires');
  if (existing?.provider === 'guest') throw new ScimFault(400, 'This address cannot be provisioned.', 'invalidValue');
  if (existing) {
    if (!existing.emailVerified) { existing.password = undefined; existing.emailVerified = true; existing.emailVerificationToken = undefined; existing.emailVerificationExpires = undefined; await existing.save(); }
    return existing;
  }
  const name = f.displayName || [f.givenName, f.familyName].filter(Boolean).join(' ') || email.split('@')[0];
  return User.create({ name: name.slice(0, 80), email, provider: 'local', emailVerified: true, onboarding: { startedAt: new Date() } });
}

export async function createUser(ctx: ScimCtx, body: unknown) {
  const f = readUserBody(body);
  if (!f.userName || !emailDomain(f.userName) || !isOneMailbox(f.userName)) throw new ScimFault(400, 'userName must be the person\'s work email address.', 'invalidValue');
  const domains = await verifiedDomains(ctx.workspaceId);
  if (!inDomains(f.userName, domains)) throw new ScimFault(400, 'userName must be an address on one of this workspace\'s verified domains.', 'invalidValue');
  const user = await accountFor(f.userName, f);
  const old = await ScimUser.findOne({ workspaceId: ctx.workspaceId, userId: user._id });
  if (old && !old.deletedAt) throw new ScimFault(409, 'A user with this userName already exists.', 'uniqueness');
  const ws = await loadWorkspace(ctx.workspaceId);
  const memberRole = ws ? roleIn(ws, String(user._id)) : null;
  // A full workspace refuses before any row or audit line exists, so the IdP's retry is a fresh create.
  if (ws && !memberRole && f.active !== false) {
    const seats = await seatState(ws);
    if (!seatVerdict(seats, seats.planName).ok) throw new ScimFault(409, 'The workspace has no free seats.', 'tooMany');
  }
  const role: ScimRole = memberRole && memberRole !== 'owner' ? memberRole : await defaultRole(ctx.workspaceId);
  const fields = { externalId: f.externalId ?? null, givenName: f.givenName, familyName: f.familyName, active: true, deletedAt: null };
  const row = old
    ? await ScimUser.findOneAndUpdate({ _id: old._id }, { $set: { ...fields, role, roleFromGroup: false } }, { new: true }) as IScimUser
    : await ScimUser.create({ workspaceId: ctx.workspaceId, userId: user._id, role, ...fields });
  auditInWorkspace(null, ctx.workspaceId, 'scim.user_created', { kind: 'member', id: String(user._id), name: user.name || 'Someone' }, 'By your identity provider (SCIM)');
  if (f.active === false) await deactivate(row); else await activate(row);
  return userResource(await ScimUser.findById(row._id) as IScimUser, user);
}

/** Applies read fields to a row (PUT and PATCH). */
async function applyFields(ctx: ScimCtx, row: IScimUser, user: IUser, f: UserFields) {
  if (f.userName !== undefined && f.userName !== user.email.toLowerCase()) throw new ScimFault(400, 'userName (the email address) cannot be changed through SCIM.', 'mutability');
  const set: Record<string, unknown> = {};
  if (f.externalId !== undefined) set.externalId = f.externalId || null;
  if (f.givenName !== undefined) set.givenName = f.givenName;
  if (f.familyName !== undefined) set.familyName = f.familyName;
  if (Object.keys(set).length) await ScimUser.updateOne({ _id: row._id }, { $set: set });
  const name = f.displayName || [f.givenName ?? row.givenName, f.familyName ?? row.familyName].filter(Boolean).join(' ');
  if ((f.displayName || f.givenName || f.familyName) && name && name !== user.name) await User.updateOne({ _id: user._id }, { $set: { name: name.slice(0, 80) } });
  if (Object.keys(set).length || name !== user.name) auditInWorkspace(null, ctx.workspaceId, 'scim.user_updated', { kind: 'member', id: String(user._id), name: name || user.name || 'Someone' }, 'By your identity provider (SCIM)');
  if (f.active === false && row.active) await deactivate(row);
  if (f.active === true && !row.active) await activate(row);
  const fresh = await ScimUser.findById(row._id) as IScimUser;
  return userResource(fresh, (await User.findById(user._id).select('email name').lean<IUser>()) ?? user);
}

export async function getUser(ctx: ScimCtx, id: string) {
  const { row, user } = await rowOf(ctx, id);
  return userResource(row, user);
}

export async function replaceUser(ctx: ScimCtx, id: string, body: unknown) {
  const { row, user } = await rowOf(ctx, id);
  const f = readUserBody(body);
  // PUT replaces: a missing `active` means active (RFC 7643 default).
  return applyFields(ctx, row, user, { ...f, active: f.active ?? true });
}

export async function patchUser(ctx: ScimCtx, id: string, body: unknown) {
  const { row, user } = await rowOf(ctx, id);
  const p = readUserPatch(body);
  if (!p.ok) throw new ScimFault(400, p.detail, 'invalidSyntax');
  return applyFields(ctx, row, user, p.fields);
}

export async function deleteUser(ctx: ScimCtx, id: string): Promise<void> {
  const { row } = await rowOf(ctx, id);
  await deactivate(row, { deleted: true });
}
