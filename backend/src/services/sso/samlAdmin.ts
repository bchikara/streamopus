import mongoose from 'mongoose';
import { SAML_MAX_METADATA_BYTES } from '../../config/ssoLimits';
import { SsoAttempt, SsoConnection } from '../../models/Sso';
import { readHttpsUrl, readIdpMetadata, readSamlConnection, samlNeedsRetest, type CertInfo, type SamlInput } from '../../utils/samlRules';
import { auditInWorkspace } from '../audit/auditLog';
import { WorkspaceError } from '../workspaceMembers';
import { idpCall } from './idpHttp';
import { fakeSamlAllowed } from './fake/fakeSaml';
import { forgetSsoRequirements } from './policy';
import { samlAvailable } from './saml';
import { ssoView, type SsoCtx } from './admin';

/**
 * Settings > Single sign-on, SAML (adv-sso). The owner pastes the IdP's
 * metadata XML, gives its metadata address, or types entity ID, sign-on URL
 * and certificate. Certificate rotation (Okta's and Entra's "add the new
 * certificate, then switch"): up to SAML_MAX_CERTS are trusted at once; a
 * save that only changes certificates keeps the passed test, so rotating
 * never locks anyone out; a new entity ID or sign-on URL needs a new test.
 * Every save is in the audit log with the certificates added and removed.
 */

const fail = (status: number, message: string, code?: string): never => { throw new WorkspaceError(status, message, code); };

/**
 * Reads the IdP metadata from its https address (services/sso/idpHttp.ts:
 * public addresses only, no redirects, 10 s, 256 KB). The address is checked
 * first, and every network failure is one message, so the answer never says
 * whether an internal name exists (security review 2026-12-17).
 */
async function fetchMetadata(raw: string): Promise<string> {
  const fake = fakeSamlAllowed();
  const url = readHttpsUrl(raw, fake ? `${fake.entityId}/metadata` : null);
  if (!url) return fail(400, 'The metadata URL must be an https address.', 'metadata');
  let a;
  try { a = await idpCall({ method: 'GET', url, headers: { Accept: 'application/samlmetadata+xml, application/xml, text/xml' } }); } catch {
    return fail(422, 'The metadata address could not be read.', 'metadata');
  }
  if (a.status !== 200 || !a.text || a.text.length > SAML_MAX_METADATA_BYTES) return fail(422, 'The metadata address did not answer with metadata.', 'metadata');
  return a.text;
}

/** The body with what metadata (pasted, or read from metadataUrl) gives filled in; typed fields win. */
async function withMetadata(b: Record<string, unknown>): Promise<Record<string, unknown>> {
  const typed = typeof b.entityId === 'string' && b.entityId.trim() && Array.isArray(b.certs) && b.certs.length;
  let xml = typeof b.metadataXml === 'string' && b.metadataXml.trim() ? b.metadataXml : null;
  if (!xml && !typed && typeof b.metadataUrl === 'string' && b.metadataUrl.trim()) xml = await fetchMetadata(b.metadataUrl.trim());
  if (!xml) return b;
  const m = readIdpMetadata(xml);
  if (!m.ok) return fail(400, m.message, 'metadata');
  return { ...b, entityId: m.entityId, ssoUrl: m.ssoUrl, certs: m.certs.map((c) => c.pem) };
}

const fingerprints = (certs: CertInfo[]): string[] => certs.map((c) => c.fingerprint.slice(0, 11));

async function store(ctx: SsoCtx, userId: string, v: SamlInput, metadataAt: Date | null) {
  const before = await SsoConnection.findOne({ workspaceId: ctx.ws._id });
  const retest = samlNeedsRetest(before, v);
  const oldCerts = new Set(before?.protocol === 'saml' ? before.saml?.certs.map((p) => p.replace(/\s+/g, '')) ?? [] : []);
  const added = v.certs.filter((c) => !oldCerts.has(c.pem.replace(/\s+/g, '')));
  const removed = oldCerts.size - (v.certs.length - added.length);
  await SsoConnection.updateOne({ workspaceId: ctx.ws._id }, {
    $set: {
      protocol: 'saml', provider: v.provider, issuer: v.entityId, defaultRole: v.defaultRole, mfaPolicy: v.mfaPolicy, updatedBy: new mongoose.Types.ObjectId(userId),
      saml: { entityId: v.entityId, ssoUrl: v.ssoUrl, certs: v.certs.map((c) => c.pem), metadataUrl: v.metadataUrl, metadataAt },
      ...(retest ? { testedAt: null, testedBy: null, enabled: false } : {}),
    },
    $unset: { clientId: 1, clientSecret: 1 },
    $setOnInsert: { createdBy: new mongoose.Types.ObjectId(userId) },
  }, { upsert: true });
  // Sign-ins and tests verified against the old setup must not finish under the new one (security review 2026-12-17).
  await SsoAttempt.deleteMany({ workspaceId: ctx.ws._id });
  if (retest) forgetSsoRequirements();
  const certNote = added.length || removed ? `; certificates added ${fingerprints(added).join(', ') || 'none'}, ${removed} removed` : '';
  auditInWorkspace(userId, ctx.ws._id, 'sso.configured', { kind: 'sso', id: String(ctx.ws._id), name: 'Single sign-on' },
    `SAML ${v.provider}, ${v.entityId}, new people join as ${v.defaultRole}, two-step: ${v.mfaPolicy}${certNote}${retest ? ' (needs a new test)' : ''}`);
  return ssoView(ctx);
}

/** PUT /api/workspaces/:id/sso {protocol: 'saml', ...}. */
export async function saveSamlConnection(ctx: SsoCtx, userId: string, body: unknown) {
  if (!samlAvailable()) return fail(503, 'SAML needs the server\'s public API address (PUBLIC_API_URL).', 'not-set-up');
  const b = await withMetadata((body ?? {}) as Record<string, unknown>);
  const v = readSamlConnection(b, fakeSamlAllowed());
  if (!v.ok) return fail(400, v.message);
  const fromMetadata = Boolean(b.metadataXml || (v.value.metadataUrl && !(body as { certs?: unknown[] }).certs?.length));
  return store(ctx, userId, v.value, fromMetadata ? new Date() : null);
}

/** POST .../sso/saml/refresh: reads the metadata address again (the IdP's new certificate, rotation). */
export async function refreshSamlMetadata(ctx: SsoCtx, userId: string) {
  const conn = await SsoConnection.findOne({ workspaceId: ctx.ws._id });
  if (!conn || conn.protocol !== 'saml' || !conn.saml?.metadataUrl) return fail(409, 'This connection has no metadata address to read.', 'no-metadata-url');
  const m = readIdpMetadata(await fetchMetadata(conn.saml.metadataUrl));
  if (!m.ok) return fail(422, m.message, 'metadata');
  const v = readSamlConnection({
    provider: conn.provider, entityId: m.entityId, ssoUrl: m.ssoUrl, certs: m.certs.map((c) => c.pem), metadataUrl: conn.saml.metadataUrl, defaultRole: conn.defaultRole, mfaPolicy: conn.mfaPolicy,
  }, fakeSamlAllowed());
  if (!v.ok) return fail(422, v.message, 'metadata');
  return store(ctx, userId, v.value, new Date());
}
