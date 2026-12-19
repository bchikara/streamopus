import mongoose from 'mongoose';
import { env } from '../../config/env';
import { CustomDomain, type ICustomDomain } from '../../models/CustomDomain';
import { Workspace } from '../../models/Workspace';
import { MAX_CUSTOM_DOMAINS, PLAN_NOTE } from '../../config/whiteLabelPlans';
import { claimVerdict, cnamePoints, readCustomHost } from '../../utils/customDomainRules';
import { TXT_NAME, newDomainToken, txtProves, txtValue } from '../../utils/ssoRules';
import { applyWhiteLabelPatch } from '../../utils/whiteLabelRules';
import type { ActivityAction } from '../../utils/activityRules';
import { auditInWorkspace } from '../audit/auditLog';
import { memberContext, WorkspaceError } from '../workspaceMembers';
import type { WorkspaceLean } from '../workspaceAccess';
import { resolveCname, resolveTxt } from '../sso/dns';
import { kitInHome } from '../brandKits';
import { clearWhiteLabelCache, homeOfWorkspace, settingsOf, workspaceOnPlan } from '../whiteLabel/whiteLabel';
import { customDomainsOn, forgetHost, ownHosts } from './resolve';

/**
 * Settings > White label and domain (adv-white-label, adv-cdn-custom):
 * owners and admins read and change it. Adding, verifying and removing a
 * domain need a fresh password (sudo, the routes add it); turning white label
 * on and adding a domain need the plan (config/whiteLabelPlans.ts).
 * Every change is an audit line (type brand / security).
 */

export interface BrandingCtx { ws: WorkspaceLean; onPlan: boolean }

const fail = (status: number, message: string, code?: string): never => { throw new WorkspaceError(status, message, code); };

export async function brandingContext(workspaceId: string, userId: string): Promise<BrandingCtx> {
  const { ws, role } = await memberContext(workspaceId, userId);
  if (role !== 'owner' && role !== 'admin') fail(403, 'Only the owner and admins can change white label and domains.');
  return { ws, onPlan: await workspaceOnPlan(ws) };
}

const audit = (userId: string, ctx: BrandingCtx, action: ActivityAction, name: string, detail?: string) =>
  auditInWorkspace(userId, ctx.ws._id, action, { kind: 'domain', id: name, name }, detail);

const domainView = (d: ICustomDomain) => ({
  id: String(d._id), host: d.host, verified: Boolean(d.verifiedAt), verifiedAt: d.verifiedAt?.toISOString() ?? null,
  checkedAt: d.checkedAt?.toISOString() ?? null, lastCheck: d.lastCheck ?? null,
  records: [
    { type: 'CNAME', name: d.host, value: env.CUSTOM_DOMAIN_TARGET },
    { type: 'TXT', name: TXT_NAME(d.host), value: txtValue(d.token) },
  ],
});

export async function brandingView(ctx: BrandingCtx) {
  const [settings, domains] = await Promise.all([settingsOf(ctx.ws._id), CustomDomain.find({ workspaceId: ctx.ws._id }).sort({ createdAt: 1 })]);
  return {
    onPlan: ctx.onPlan, planNote: ctx.onPlan ? null : PLAN_NOTE, whiteLabel: settings,
    domainsOn: customDomainsOn(), target: env.CUSTOM_DOMAIN_TARGET || null, domains: domains.map(domainView),
  };
}

/** PUT white label: {on?, brandId?, favicon?, senderName?}. Turning it on needs the plan; off always works. */
export async function saveWhiteLabel(ctx: BrandingCtx, userId: string, body: unknown) {
  const cur = await settingsOf(ctx.ws._id);
  const r = applyWhiteLabelPatch(cur, body);
  if (!r.ok) return fail(400, r.message);
  if (r.value.on && !ctx.onPlan) return fail(402, PLAN_NOTE, 'plan');
  if (r.value.brandId && !(await kitInHome(homeOfWorkspace(ctx.ws), r.value.brandId))) return fail(400, 'Pick one of this workspace\'s brand kits.');
  await Workspace.updateOne({ _id: ctx.ws._id }, { $set: { 'settings.whiteLabel': r.value } });
  clearWhiteLabelCache(ctx.ws._id);
  const action: ActivityAction = r.value.on !== cur.on ? (r.value.on ? 'white_label.on' : 'white_label.off') : 'white_label.changed';
  auditInWorkspace(userId, ctx.ws._id, action, { kind: 'workspace', id: String(ctx.ws._id), name: ctx.ws.name });
  return brandingView(ctx);
}

export async function addCustomDomain(ctx: BrandingCtx, userId: string, raw: unknown) {
  if (!customDomainsOn()) return fail(503, 'Custom domains are coming soon to Cue.', 'not-set-up');
  if (!ctx.onPlan) return fail(402, PLAN_NOTE, 'plan');
  const host = readCustomHost(raw);
  if (!host) return fail(400, 'Enter a subdomain you own, like live.acme.com.');
  const v = claimVerdict(host, ownHosts());
  if (!v.ok) return fail(400, v.message);
  if ((await CustomDomain.countDocuments({ workspaceId: ctx.ws._id })) >= MAX_CUSTOM_DOMAINS) return fail(409, 'This workspace already has a domain. Remove it to use another.', 'limit');
  if (await CustomDomain.exists({ host, verifiedAt: { $type: 'date' } })) return fail(409, 'Another workspace already uses this domain.', 'taken');
  try {
    await CustomDomain.create({ workspaceId: ctx.ws._id, host, token: newDomainToken(), addedBy: new mongoose.Types.ObjectId(userId) });
  } catch (e) {
    if ((e as { code?: number }).code === 11000) return fail(409, 'This domain is already added.', 'exists');
    throw e;
  }
  audit(userId, ctx, 'domain.added', host);
  return brandingView(ctx);
}

async function domainOf(ctx: BrandingCtx, id: string): Promise<ICustomDomain> {
  const d = mongoose.Types.ObjectId.isValid(id) ? await CustomDomain.findOne({ _id: id, workspaceId: ctx.ws._id }) : null;
  return d ?? fail(404, 'Domain not found');
}

/** Reads the TXT and CNAME records now; both must be right. */
export async function verifyCustomDomain(ctx: BrandingCtx, userId: string, id: string) {
  const d = await domainOf(ctx, id);
  if (d.verifiedAt) return brandingView(ctx);
  if (!ctx.onPlan) return fail(402, PLAN_NOTE, 'plan');
  let txt: string[][]; let cname: string[];
  try { [txt, cname] = await Promise.all([resolveTxt(TXT_NAME(d.host)), resolveCname(d.host)]); } catch { return fail(503, 'DNS could not be read just now. Try again in a minute.', 'dns'); }
  const found = { txt: txtProves(txt, d.token), cname: cnamePoints(cname, env.CUSTOM_DOMAIN_TARGET) };
  await CustomDomain.updateOne({ _id: d._id }, { $set: { checkedAt: new Date(), lastCheck: found } });
  if (!found.txt || !found.cname) {
    const missing = [!found.cname ? `the CNAME on ${d.host}` : '', !found.txt ? `the TXT record on ${TXT_NAME(d.host)}` : ''].filter(Boolean).join(' and ');
    return fail(409, `We could not find ${missing} yet. DNS changes can take up to an hour to show.`, 'not-found');
  }
  try {
    await CustomDomain.updateOne({ _id: d._id, verifiedAt: null }, { $set: { verifiedAt: new Date(), lastProvedAt: new Date(), failedChecks: 0, firstFailedAt: null } });
  } catch (e) {
    if ((e as { code?: number }).code === 11000) return fail(409, 'Another workspace has already verified this domain.', 'taken');
    throw e;
  }
  await forgetHost(d.host);
  audit(userId, ctx, 'domain.verified', d.host);
  return brandingView(ctx);
}

/** Removes the domain; its pages stop answering on it at once (the cached answer is deleted before replying). */
export async function removeCustomDomain(ctx: BrandingCtx, userId: string, id: string) {
  const d = await domainOf(ctx, id);
  await CustomDomain.deleteOne({ _id: d._id });
  await forgetHost(d.host);
  audit(userId, ctx, 'domain.removed', d.host);
  return brandingView(ctx);
}

/** Removes every domain of a workspace that is being deleted. */
export async function dropDomainsOf(workspaceId: unknown): Promise<void> {
  const rows = await CustomDomain.find({ workspaceId }).select('host').lean<Array<{ host: string }>>();
  await CustomDomain.deleteMany({ workspaceId });
  await Promise.all(rows.map((r) => forgetHost(r.host)));
}
