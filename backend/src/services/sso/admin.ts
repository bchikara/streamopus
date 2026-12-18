import mongoose from 'mongoose';
import { env } from '../../config/env';
import { SsoAttempt, SsoConnection, SsoDomain, SsoIdentity, type ISsoConnection, type ISsoDomain } from '../../models/Sso';
import { seal } from '../../utils/secretBox';
import {
  TXT_NAME, isClaimableDomain, needsRetest, newDomainToken, readConnection, readDomain, txtProves, txtValue,
} from '../../utils/ssoRules';
import { auditInWorkspace, type AuditTarget } from '../audit/auditLog';
import type { ActivityAction } from '../../utils/activityRules';
import { memberContext, WorkspaceError } from '../workspaceMembers';
import { isPersonal, type WorkspaceLean } from '../workspaceAccess';
import { resolveTxt } from './dns';
import { endNonSsoSignIns, forgetSsoRequirements } from './policy';
import { fakeIssuerAllowed } from './fake/fakeIdp';
import { fakeSamlAllowed } from './fake/fakeSaml';
import { samlAvailable, samlSpUrls } from './saml';
import { readCert, type CertInfo } from '../../utils/samlRules';
import { discover } from './oidc';
import { IdpError } from './idpHttp';

/**
 * Settings > Single sign-on (adv-sso): the workspace's OIDC connection and
 * its domains. Owners and admins see it; only the owner changes it (who can
 * sign in to the team is the owner's call, as with GitHub's organization
 * owners). The order the screen walks through (WorkOS Admin Portal):
 * connection -> test sign-in -> domain + TXT record -> turn on -> require.
 */

type Id = mongoose.Types.ObjectId;
const MAX_DOMAINS = 10;

export interface SsoCtx { ws: WorkspaceLean; isOwner: boolean }

const fail = (status: number, message: string, code?: string): never => { throw new WorkspaceError(status, message, code); };

export async function ssoContext(workspaceId: string, userId: string, write: boolean): Promise<SsoCtx> {
  const { ws, role } = await memberContext(workspaceId, userId);
  if (role !== 'owner' && role !== 'admin') fail(403, 'Only the owner and admins can see single sign-on.');
  if (isPersonal(ws)) fail(409, 'Single sign-on is for team workspaces. Make a team first.', 'personal');
  if (write && role !== 'owner') fail(403, 'Only the workspace owner can change single sign-on.', 'owner-only');
  return { ws, isOwner: role === 'owner' };
}

export const ssoRedirectUri = (): string => `${env.FRONTEND_URL.split(',')[0].trim().replace(/\/+$/, '')}/sso/callback`;

const domainView = (d: ISsoDomain) => ({
  id: String(d._id), domain: d.domain, verified: Boolean(d.verifiedAt), verifiedAt: d.verifiedAt?.toISOString() ?? null,
  checkedAt: d.checkedAt?.toISOString() ?? null, requireSso: d.requireSso, txt: { name: TXT_NAME(d.domain), value: txtValue(d.token) },
});

const samlView = (c: ISsoConnection) => (c.protocol === 'saml' && c.saml ? {
  entityId: c.saml.entityId, ssoUrl: c.saml.ssoUrl, metadataUrl: c.saml.metadataUrl ?? null, metadataAt: c.saml.metadataAt?.toISOString() ?? null,
  certs: c.saml.certs.map((pem) => readCert(pem, 0)).filter((x): x is CertInfo => Boolean(x)).map((x) => ({ pem: x.pem, fingerprint: x.fingerprint, notAfter: x.notAfter, subject: x.subject })),
} : null);

const connectionView = (c: ISsoConnection | null) => (c ? {
  protocol: c.protocol ?? 'oidc', provider: c.provider, issuer: c.issuer, clientId: c.clientId ?? '', hasSecret: c.protocol !== 'saml', defaultRole: c.defaultRole, mfaPolicy: c.mfaPolicy,
  enabled: c.enabled, testedAt: c.testedAt?.toISOString() ?? null, updatedAt: c.updatedAt.toISOString(), saml: samlView(c),
} : null);

export async function ssoView(ctx: SsoCtx) {
  const [conn, domains] = await Promise.all([SsoConnection.findOne({ workspaceId: ctx.ws._id }), SsoDomain.find({ workspaceId: ctx.ws._id }).sort({ createdAt: 1 })]);
  return {
    canEdit: ctx.isOwner, redirectUri: ssoRedirectUri(), connection: connectionView(conn), domains: domains.map(domainView), fakeIssuer: fakeIssuerAllowed(),
    sp: samlAvailable() ? samlSpUrls(String(ctx.ws._id)) : null, fakeSaml: fakeSamlAllowed(),
  };
}

const audit = (userId: string, ctx: SsoCtx, action: ActivityAction, detail?: string, target: AuditTarget = { kind: 'sso', id: String(ctx.ws._id), name: 'Single sign-on' }) =>
  auditInWorkspace(userId, ctx.ws._id, action, target, detail);

/** PUT: create or change the connection. A new issuer, client or secret needs a new test and turns SSO off until then. */
export async function saveConnection(ctx: SsoCtx, userId: string, body: unknown) {
  const before = await SsoConnection.findOne({ workspaceId: ctx.ws._id });
  const v = readConnection(body, Boolean(before && before.protocol !== 'saml'), fakeIssuerAllowed());
  if (!v.ok) return fail(400, v.message);
  try { await discover(v.value.issuer, true); } catch (e) { return fail(422, e instanceof IdpError ? e.message : 'The provider could not be reached.', 'discovery'); }
  const retest = needsRetest(before && before.protocol !== 'saml' ? { issuer: before.issuer, clientId: before.clientId ?? '' } : null, v.value);
  const set: Record<string, unknown> = {
    protocol: 'oidc', saml: null, provider: v.value.provider, issuer: v.value.issuer, clientId: v.value.clientId, defaultRole: v.value.defaultRole, mfaPolicy: v.value.mfaPolicy,
    updatedBy: new mongoose.Types.ObjectId(userId), ...(v.value.clientSecret ? { clientSecret: seal(v.value.clientSecret, 'platform-tokens') } : {}),
    ...(retest ? { testedAt: null, testedBy: null, enabled: false } : {}),
  };
  await SsoConnection.updateOne({ workspaceId: ctx.ws._id }, { $set: set, $setOnInsert: { createdBy: new mongoose.Types.ObjectId(userId) } }, { upsert: true });
  audit(userId, ctx, 'sso.configured', `${v.value.provider}, ${v.value.issuer}, new people join as ${v.value.defaultRole}, two-step: ${v.value.mfaPolicy}${retest ? ' (needs a new test)' : ''}`);
  return ssoView(ctx);
}

export async function addDomain(ctx: SsoCtx, userId: string, raw: unknown) {
  const domain = readDomain(raw);
  if (!domain) return fail(400, 'Enter a domain like acme.com.');
  if (!isClaimableDomain(domain)) return fail(400, 'Shared email domains like gmail.com cannot be claimed.');
  if ((await SsoDomain.countDocuments({ workspaceId: ctx.ws._id })) >= MAX_DOMAINS) return fail(409, `A workspace can claim up to ${MAX_DOMAINS} domains.`);
  if (await SsoDomain.exists({ domain, verifiedAt: { $type: 'date' }, workspaceId: { $ne: ctx.ws._id } })) return fail(409, 'Another workspace has already verified this domain.', 'taken');
  try {
    await SsoDomain.create({ workspaceId: ctx.ws._id, domain, token: newDomainToken(), addedBy: new mongoose.Types.ObjectId(userId) });
  } catch (e) {
    if ((e as { code?: number }).code === 11000) return fail(409, 'This domain is already on the list.');
    throw e;
  }
  audit(userId, ctx, 'sso.domain_added', undefined, { kind: 'domain', id: domain, name: domain });
  return ssoView(ctx);
}

async function domainOf(ctx: SsoCtx, domainId: string): Promise<ISsoDomain> {
  const d = mongoose.Types.ObjectId.isValid(domainId) ? await SsoDomain.findOne({ _id: domainId, workspaceId: ctx.ws._id }) : null;
  return d ?? fail(404, 'Domain not found');
}

/** Looks for the TXT record now. */
export async function verifyDomain(ctx: SsoCtx, userId: string, domainId: string) {
  const d = await domainOf(ctx, domainId);
  if (d.verifiedAt) return ssoView(ctx);
  let records: string[][];
  try { records = await resolveTxt(TXT_NAME(d.domain)); } catch { return fail(503, 'DNS could not be read just now. Try again in a minute.', 'dns'); }
  await SsoDomain.updateOne({ _id: d._id }, { $set: { checkedAt: new Date() } });
  if (!txtProves(records, d.token)) return fail(409, `No matching TXT record on ${TXT_NAME(d.domain)} yet. DNS changes can take up to an hour to show.`, 'not-found');
  try {
    await SsoDomain.updateOne({ _id: d._id, verifiedAt: null }, { $set: { verifiedAt: new Date(), lastProvedAt: new Date(), failedChecks: 0, firstFailedAt: null } });
  } catch (e) {
    if ((e as { code?: number }).code === 11000) return fail(409, 'Another workspace has already verified this domain.', 'taken');
    throw e;
  }
  audit(userId, ctx, 'sso.domain_verified', undefined, { kind: 'domain', id: d.domain, name: d.domain });
  return ssoView(ctx);
}

export async function removeDomain(ctx: SsoCtx, userId: string, domainId: string) {
  const d = await domainOf(ctx, domainId);
  await SsoDomain.deleteOne({ _id: d._id });
  audit(userId, ctx, 'sso.domain_removed', undefined, { kind: 'domain', id: d.domain, name: d.domain });
  return ssoView(ctx);
}

/** Turn SSO on (needs a passed test and a verified domain) or off. */
export async function setEnabled(ctx: SsoCtx, userId: string, on: unknown) {
  if (typeof on !== 'boolean') return fail(400, 'Say on or off.');
  const conn = await SsoConnection.findOne({ workspaceId: ctx.ws._id });
  if (!conn) return fail(409, 'Set up the connection first.', 'no-connection');
  if (on && !conn.testedAt) return fail(409, 'Run a test sign-in first, so a broken setup never locks anyone out.', 'test-first');
  if (on && !(await SsoDomain.exists({ workspaceId: ctx.ws._id, verifiedAt: { $type: 'date' } }))) return fail(409, 'Verify at least one domain first.', 'domain-first');
  if (conn.enabled === on) return ssoView(ctx);
  await SsoConnection.updateOne({ _id: conn._id }, { $set: { enabled: on, updatedBy: new mongoose.Types.ObjectId(userId) } });
  forgetSsoRequirements();
  audit(userId, ctx, on ? 'sso.enabled' : 'sso.disabled');
  return ssoView(ctx);
}

/** "Require SSO for this domain": ends that domain's other sign-ins (the owner's stay). */
export async function setRequired(ctx: SsoCtx, userId: string, domainId: string, on: unknown) {
  if (typeof on !== 'boolean') return fail(400, 'Say on or off.');
  const d = await domainOf(ctx, domainId);
  if (on && !d.verifiedAt) return fail(409, 'Verify the domain first.', 'domain-first');
  if (on && !(await SsoConnection.exists({ workspaceId: ctx.ws._id, enabled: true }))) return fail(409, 'Turn single sign-on on first.', 'sso-off');
  if (d.requireSso === on) return ssoView(ctx);
  await SsoDomain.updateOne({ _id: d._id }, { $set: { requireSso: on } });
  forgetSsoRequirements();
  const ended = on ? await endNonSsoSignIns(d.domain, String(ctx.ws.ownerId)) : 0;
  audit(userId, ctx, on ? 'sso.required' : 'sso.not_required', on ? `${d.domain}; ${ended} other sign-ins ended` : d.domain, { kind: 'domain', id: d.domain, name: d.domain });
  return ssoView(ctx);
}

/** Removes the connection; domains stay claimed, nothing is required any more. */
export async function removeConnection(ctx: SsoCtx, userId: string) {
  await SsoConnection.deleteOne({ workspaceId: ctx.ws._id });
  await SsoDomain.updateMany({ workspaceId: ctx.ws._id }, { $set: { requireSso: false } });
  audit(userId, ctx, 'sso.disabled', 'Connection removed');
  return ssoView(ctx);
}

/** A workspace removed: its SSO goes with it. */
export async function purgeSsoOf(workspaceIds: Id[]): Promise<void> {
  if (!workspaceIds.length) return;
  await Promise.all([
    SsoConnection.deleteMany({ workspaceId: { $in: workspaceIds } }), SsoDomain.deleteMany({ workspaceId: { $in: workspaceIds } }),
    SsoIdentity.deleteMany({ workspaceId: { $in: workspaceIds } }), SsoAttempt.deleteMany({ workspaceId: { $in: workspaceIds } }),
  ]);
}
