import mongoose from 'mongoose';
import { ScimUser, type IScimUser } from '../../models/Scim';
import { Workspace } from '../../models/Workspace';
import User from '../../models/User';
import { SCHEMA, SCIM_GROUPS, groupById, groupByName, readFilter, readGroupPatch, type ScimGroup } from '../../utils/scimRules';
import { emailDomain } from '../../utils/ssoRules';
import { auditInWorkspace } from '../audit/auditLog';
import { loadWorkspace, roleIn } from '../workspaceAccess';
import { SsoConnection } from '../../models/Sso';
import { ScimFault } from './errors';
import { scimBaseUrl, type ScimCtx } from './tokens';
import { verifiedDomains } from './users';

/**
 * /scim/v2/Groups (adv-sso): three fixed groups, one per workspace role
 * (Cue Admins, Cue Editors, Cue Viewers), like Linear's and Slack's role
 * groups. They cannot be made, renamed or deleted; the IdP links its own
 * groups to them by name ("Push groups" -> link) and adds or removes members.
 * Adding someone gives them that role; removing them from their group puts
 * them back on the connection's default role. Only provisioned people on a
 * verified domain count; the owner's role never changes.
 */

type Id = mongoose.Types.ObjectId;

async function membersOf(ctx: ScimCtx): Promise<Array<{ row: IScimUser; email: string; name: string }>> {
  const domains = await verifiedDomains(ctx.workspaceId);
  const rows = await ScimUser.find({ workspaceId: ctx.workspaceId, deletedAt: null, roleFromGroup: true }).limit(10_000);
  const users = await User.find({ _id: { $in: rows.map((r) => r.userId) } }).select('email name').lean<Array<{ _id: Id; email: string; name: string }>>();
  const byId = new Map(users.map((u) => [String(u._id), u]));
  return rows.flatMap((row) => {
    const u = byId.get(String(row.userId));
    const d = emailDomain(u?.email);
    return u && d && domains.has(d) ? [{ row, email: u.email, name: u.name }] : [];
  });
}

async function groupResource(ctx: ScimCtx, g: ScimGroup) {
  const members = (await membersOf(ctx)).filter((m) => m.row.role === g.role);
  return {
    schemas: [SCHEMA.group], id: g.id, displayName: g.displayName,
    members: members.map((m) => ({ value: String(m.row._id), display: m.name || m.email, $ref: `${scimBaseUrl()}/Users/${String(m.row._id)}` })),
    meta: { resourceType: 'Group', location: `${scimBaseUrl()}/Groups/${g.id}` },
  };
}

export async function listGroups(ctx: ScimCtx, q: Record<string, unknown>) {
  const filter = readFilter(q.filter, ['displayName']);
  if (filter === 'invalid') throw new ScimFault(400, 'Only "displayName eq" is supported.', 'invalidFilter');
  const groups = filter ? [groupByName(filter.value)].filter((g): g is ScimGroup => Boolean(g)) : [...SCIM_GROUPS];
  const excluded = String(q.excludedAttributes ?? '').toLowerCase().includes('members');
  const Resources = await Promise.all(groups.map(async (g) => {
    const r = await groupResource(ctx, g);
    return excluded ? { ...r, members: undefined } : r;
  }));
  return { schemas: [SCHEMA.list], totalResults: Resources.length, startIndex: 1, itemsPerPage: Resources.length, Resources };
}

export async function getGroup(ctx: ScimCtx, id: string) {
  const g = groupById(id);
  if (!g) throw new ScimFault(404, 'Resource not found');
  return groupResource(ctx, g);
}

/** Sets one provisioned person's role (or back to the default with `role: null`). */
async function setRole(ctx: ScimCtx, scimId: string, role: ScimGroup['role'] | null, domains: Set<string>): Promise<void> {
  if (!mongoose.Types.ObjectId.isValid(scimId)) return;
  const row = await ScimUser.findOne({ _id: scimId, workspaceId: ctx.workspaceId, deletedAt: null });
  const user = row ? await User.findById(row.userId).select('email name').lean<{ email: string; name: string }>() : null;
  const d = emailDomain(user?.email);
  if (!row || !user || !d || !domains.has(d)) throw new ScimFault(400, `Member ${scimId} is not a user of this workspace.`, 'invalidValue');
  const ws = await loadWorkspace(ctx.workspaceId);
  if (!ws || String(ws.ownerId) === String(row.userId)) return;
  const conn = await SsoConnection.findOne({ workspaceId: ctx.workspaceId }).select('defaultRole').lean<{ defaultRole?: ScimGroup['role'] }>();
  const next = role ?? conn?.defaultRole ?? 'viewer';
  if (row.role === next && row.roleFromGroup === Boolean(role)) return;
  await ScimUser.updateOne({ _id: row._id }, { $set: { role: next, roleFromGroup: Boolean(role) } });
  if (row.active && roleIn(ws, String(row.userId))) await Workspace.updateOne({ _id: ws._id, 'members.userId': row.userId }, { $set: { 'members.$.role': next } });
  auditInWorkspace(null, ctx.workspaceId, 'scim.role_changed', { kind: 'member', id: String(row.userId), name: user.name || 'Someone' }, `Now ${next}, by your identity provider (SCIM)`);
}

export async function patchGroup(ctx: ScimCtx, id: string, body: unknown) {
  const g = groupById(id);
  if (!g) throw new ScimFault(404, 'Resource not found');
  const p = readGroupPatch(body);
  if (!p.ok) throw new ScimFault(400, p.detail, 'mutability');
  const domains = await verifiedDomains(ctx.workspaceId);
  if (p.replace) {
    const keep = new Set(p.replace);
    for (const m of (await membersOf(ctx)).filter((x) => x.row.role === g.role && !keep.has(String(x.row._id)))) await setRole(ctx, String(m.row._id), null, domains);
    for (const sid of p.replace) await setRole(ctx, sid, g.role, domains);
  }
  for (const sid of p.add) await setRole(ctx, sid, g.role, domains);
  for (const sid of p.remove) {
    const row = mongoose.Types.ObjectId.isValid(sid) ? await ScimUser.findOne({ _id: sid, workspaceId: ctx.workspaceId, deletedAt: null }).select('role roleFromGroup').lean<{ role: string; roleFromGroup: boolean }>() : null;
    if (row?.roleFromGroup && row.role === g.role) await setRole(ctx, sid, null, domains);
  }
  return groupResource(ctx, g);
}

/** PUT on a group: displayName must stay; members replace. */
export async function replaceGroup(ctx: ScimCtx, id: string, body: unknown) {
  const g = groupById(id);
  if (!g) throw new ScimFault(404, 'Resource not found');
  const b = (body ?? {}) as { displayName?: unknown; members?: unknown };
  if (b.displayName !== undefined && b.displayName !== g.displayName) throw new ScimFault(400, 'Cue\'s role groups cannot be renamed.', 'mutability');
  return patchGroup(ctx, id, { Operations: [{ op: 'replace', path: 'members', value: Array.isArray(b.members) ? b.members : [] }] });
}
