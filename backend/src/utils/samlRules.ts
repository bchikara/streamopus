import crypto from 'node:crypto';
import { SAML_MAX_CERTS, SAML_MAX_METADATA_BYTES } from '../config/ssoLimits';
import { emailDomain, type SsoRole } from './ssoRules';
import { isOneMailbox } from './authRules';
import { parseXml, type XDocument, type XElement, type XNode } from './xmlDom';

export { parseXml };

/**
 * SAML 2.0 sign-in (adv-sso), the rules only: no database, no network.
 * services/sso/saml.ts runs @node-saml/node-saml for the signature, audience,
 * time and InResponseTo checks and these around it:
 *
 * - `responseRefusal` looks at the posted XML before anything trusts it:
 *   no DOCTYPE or entities, a samlp:Response root, exactly one Assertion
 *   (a direct child) and no EncryptedAssertion anywhere, at most one
 *   Signature on the Response and one on the Assertion and none elsewhere
 *   (XML signature wrapping moves a signed element somewhere the verifier
 *   finds it while the reader reads another), only RSA-SHA256/512 with
 *   SHA-256/512 digests (no SHA-1, no HMAC), and a Destination that is our ACS.
 * - `confirmationRefusal` reads the verified assertion: a bearer
 *   SubjectConfirmation whose Recipient is our ACS and whose InResponseTo is
 *   the request we sent.
 * - `readIdpMetadata` and `readCert` take what an owner pastes.
 *
 * Patterns: WorkOS and Okta app setup (copy the SP values, paste the IdP
 * metadata), GitHub's SAML for organizations (certificate list, test first).
 */

export const SAML_NS = { protocol: 'urn:oasis:names:tc:SAML:2.0:protocol', assertion: 'urn:oasis:names:tc:SAML:2.0:assertion', dsig: 'http://www.w3.org/2000/09/xmldsig#', md: 'urn:oasis:names:tc:SAML:2.0:metadata' } as const;
export const REDIRECT_BINDING = 'urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect';
const BEARER = 'urn:oasis:names:tc:SAML:2.0:cm:bearer';

const SIG_ALGS = new Set(['http://www.w3.org/2001/04/xmldsig-more#rsa-sha256', 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha512']);
const DIGEST_ALGS = new Set(['http://www.w3.org/2001/04/xmlenc#sha256', 'http://www.w3.org/2001/04/xmlenc#sha512']);

export type SamlProvider = 'okta' | 'entra' | 'google' | 'saml';
export const SAML_PROVIDER_LIST: readonly SamlProvider[] = ['okta', 'entra', 'google', 'saml'];

// ---- XML ------------------------------------------------------------------

const all = (root: XDocument | XElement, ns: string, name: string): XElement[] => Array.from(root.getElementsByTagNameNS(ns, name));
const children = (el: XElement, ns: string, name: string): XElement[] => Array.from(el.childNodes)
  .filter((n: XNode): n is XElement => n.nodeType === 1 && (n as XElement).namespaceURI === ns && (n as XElement).localName === name);
const text = (el: XElement | undefined): string => (el?.textContent ?? '').trim();

// ---- The posted response --------------------------------------------------

export type Refusal = { ok: true } | { ok: false; reason: string };

function signaturesRefusal(doc: XDocument, root: XElement, assertion: XElement): Refusal {
  const sigs = all(doc, SAML_NS.dsig, 'Signature');
  if (sigs.length > 2) return { ok: false, reason: 'signatures' };
  for (const s of sigs) {
    if (s.parentNode !== root && s.parentNode !== assertion) return { ok: false, reason: 'signature-placement' };
    const method = all(s, SAML_NS.dsig, 'SignatureMethod')[0]?.getAttribute('Algorithm') ?? '';
    if (!SIG_ALGS.has(method)) return { ok: false, reason: 'signature-algorithm' };
    const digests = all(s, SAML_NS.dsig, 'DigestMethod');
    if (!digests.length || digests.some((d) => !DIGEST_ALGS.has(d.getAttribute('Algorithm') ?? ''))) return { ok: false, reason: 'digest-algorithm' };
    if (all(s, SAML_NS.dsig, 'Reference').length !== 1) return { ok: false, reason: 'references' };
  }
  return { ok: true };
}

/** Structure of the decoded SAMLResponse before any verification (see the header). */
export function responseRefusal(xml: string, acsUrl: string): Refusal {
  const doc = parseXml(xml);
  if (!doc) return { ok: false, reason: 'xml' };
  const root = doc.documentElement;
  if (!root || root.namespaceURI !== SAML_NS.protocol || root.localName !== 'Response') return { ok: false, reason: 'root' };
  if (all(doc, '*', 'EncryptedAssertion').length) return { ok: false, reason: 'encrypted' };
  const assertions = all(doc, '*', 'Assertion');
  const direct = children(root, SAML_NS.assertion, 'Assertion');
  if (assertions.length !== 1 || direct.length !== 1 || direct[0] !== assertions[0]) return { ok: false, reason: 'assertions' };
  if (root.getAttribute('Destination') !== acsUrl) return { ok: false, reason: 'destination' };
  return signaturesRefusal(doc, root, direct[0]);
}

/** The verified assertion names us and our request: a bearer confirmation for our ACS answering `requestId`. */
export function confirmationRefusal(assertionXml: string, acsUrl: string, requestId: string): Refusal {
  const doc = parseXml(assertionXml);
  if (!doc) return { ok: false, reason: 'xml' };
  const bearer = all(doc, SAML_NS.assertion, 'SubjectConfirmation').filter((c) => c.getAttribute('Method') === BEARER);
  const data = bearer.flatMap((c) => children(c, SAML_NS.assertion, 'SubjectConfirmationData'));
  if (!data.length) return { ok: false, reason: 'no-bearer' };
  if (!data.every((d) => d.getAttribute('Recipient') === acsUrl)) return { ok: false, reason: 'recipient' };
  if (!data.every((d) => d.getAttribute('InResponseTo') === requestId)) return { ok: false, reason: 'in-response-to' };
  return { ok: true };
}

// ---- Who signed in --------------------------------------------------------

const EMAIL_KEYS = ['email', 'mail', 'Email', 'emailaddress', 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress', 'urn:oid:0.9.2342.19200300.100.1.3', 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/upn'];
const NAME_KEYS = ['displayName', 'name', 'http://schemas.microsoft.com/identity/claims/displayname', 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name'];
const GIVEN_KEYS = ['firstName', 'givenName', 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname', 'urn:oid:2.5.4.42'];
const FAMILY_KEYS = ['lastName', 'surname', 'sn', 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname', 'urn:oid:2.5.4.4'];
const AMR_KEYS = ['http://schemas.microsoft.com/claims/authnmethodsreferences', 'amr'];
const EMAIL_FORMAT = 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress';

const first = (v: unknown): string => (Array.isArray(v) ? first(v[0]) : typeof v === 'string' ? v.trim() : '');
const pick = (p: Record<string, unknown>, keys: string[]): string => keys.map((k) => first(p[k])).find(Boolean) ?? '';
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(first) : [first(v)]).filter(Boolean);

export type SamlPerson = { ok: true; sub: string; email: string; name: string; mfa: boolean } | { ok: false; reason: string };

/** The person from a node-saml profile and the verified assertion's XML. */
export function samlPerson(p: Record<string, unknown>, assertionXml: string): SamlPerson {
  const sub = typeof p.nameID === 'string' ? p.nameID.trim() : '';
  if (!sub || sub.length > 255) return { ok: false, reason: 'name-id' };
  const raw = pick(p, EMAIL_KEYS) || (p.nameIDFormat === EMAIL_FORMAT ? sub : '');
  const email = raw.toLowerCase();
  if (!emailDomain(email) || !isOneMailbox(email)) return { ok: false, reason: 'email' };
  const given = pick(p, GIVEN_KEYS); const family = pick(p, FAMILY_KEYS);
  const name = (pick(p, NAME_KEYS) || [given, family].filter(Boolean).join(' ')).slice(0, 80);
  return { ok: true, sub, email, name: name.includes('@') ? '' : name, mfa: samlDidMfa(p, assertionXml) };
}

/**
 * Did the IdP do MFA? An AuthnContextClassRef naming it (Okta's and the
 * REFEDS profiles, Entra's multipleauthn) or Entra's authnmethodsreferences
 * attribute. Plain password contexts never count. The last segment of the
 * value must be one of the names below, so `.../no-mfa` is not MFA.
 */
const MFA_NAMES = new Set(['mfa', 'multipleauthn', 'multifactor', 'mobiletwofactorcontract', 'phishing-resistant', 'phr', 'otp', 'hwk', 'swk', 'fido']);

export function samlDidMfa(p: Record<string, unknown>, assertionXml: string): boolean {
  const doc = parseXml(assertionXml);
  const refs = doc ? all(doc, SAML_NS.assertion, 'AuthnContextClassRef').map((e) => text(e)) : [];
  const amr = AMR_KEYS.flatMap((k) => list(p[k]));
  return [...refs, ...amr].some((v) => MFA_NAMES.has((v.toLowerCase().split(/[/:#]/).filter(Boolean).pop() ?? '')));
}

/** SsoIdentity issuer for a SAML IdP: kept per workspace, since an entity ID proves nothing across workspaces. */
export const samlIssuerKey = (workspaceId: string, entityId: string): string => `saml:${workspaceId}:${entityId}`;

// ---- What an owner pastes -------------------------------------------------

export interface CertInfo { pem: string; fingerprint: string; notAfter: string; subject: string }

const pemOf = (body: string): string => `-----BEGIN CERTIFICATE-----\n${body.match(/.{1,64}/g)?.join('\n') ?? ''}\n-----END CERTIFICATE-----\n`;

/** A signing certificate as pasted (PEM or the bare base64 from metadata), or null when it is not a usable one. */
export function readCert(raw: unknown, nowMs = Date.now()): CertInfo | null {
  if (typeof raw !== 'string' || raw.length > 16_384) return null;
  const body = raw.replace(/-----(BEGIN|END) CERTIFICATE-----/g, '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(body)) return null;
  try {
    const x = new crypto.X509Certificate(pemOf(body));
    const key = x.publicKey;
    if (key.asymmetricKeyType !== 'rsa' || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) return null;
    if (Date.parse(x.validTo) < nowMs) return null;
    return { pem: pemOf(body), fingerprint: x.fingerprint256, notAfter: new Date(x.validTo).toISOString(), subject: x.subject.replace(/\n/g, ', ').slice(0, 200) };
  } catch {
    return null;
  }
}

export type MetadataVerdict = { ok: true; entityId: string; ssoUrl: string; certs: CertInfo[] } | { ok: false; message: string };

/** IdP metadata XML (Okta "Identity Provider metadata", Entra "Federation Metadata XML"). */
export function readIdpMetadata(xml: unknown): MetadataVerdict {
  if (typeof xml !== 'string' || !xml.trim() || xml.length > SAML_MAX_METADATA_BYTES) return { ok: false, message: 'Paste the identity provider\'s metadata XML.' };
  const doc = parseXml(xml.trim());
  const entities = doc ? all(doc, SAML_NS.md, 'EntityDescriptor') : [];
  const withIdp = entities.filter((e) => children(e, SAML_NS.md, 'IDPSSODescriptor').length);
  if (withIdp.length !== 1) return { ok: false, message: 'That is not the metadata of one SAML identity provider.' };
  const entity = withIdp[0];
  const idp = children(entity, SAML_NS.md, 'IDPSSODescriptor')[0];
  const sso = children(idp, SAML_NS.md, 'SingleSignOnService').find((s) => s.getAttribute('Binding') === REDIRECT_BINDING);
  const keys = children(idp, SAML_NS.md, 'KeyDescriptor').filter((k) => !k.getAttribute('use') || k.getAttribute('use') === 'signing');
  const certs = keys.flatMap((k) => all(k, SAML_NS.dsig, 'X509Certificate')).map((c) => readCert(text(c))).filter((c): c is CertInfo => Boolean(c));
  const unique = [...new Map(certs.map((c) => [c.fingerprint, c])).values()];
  if (!sso) return { ok: false, message: 'The metadata has no HTTP-Redirect sign-on address.' };
  if (!unique.length) return { ok: false, message: 'The metadata has no current RSA signing certificate (2048 bits or more).' };
  return { ok: true, entityId: entity.getAttribute('entityID') ?? '', ssoUrl: sso.getAttribute('Location') ?? '', certs: unique.slice(0, SAML_MAX_CERTS) };
}

/** An https address on a public-looking host (the IdP's sign-on page, the metadata address). */
export function readHttpsUrl(raw: unknown, allowExact: string | null = null): string | null {
  if (typeof raw !== 'string' || raw.length > 2048) return null;
  const v = raw.trim();
  if (allowExact && v === allowExact) return v;
  let u: URL;
  try { u = new URL(v); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.hash || (u.port && u.port !== '443')) return null;
  if (/\.(test|invalid|localhost|local|internal)$/i.test(u.hostname) || !u.hostname.includes('.')) return null;
  return u.toString();
}

export interface SamlInput { provider: SamlProvider; entityId: string; ssoUrl: string; certs: CertInfo[]; metadataUrl: string | null; defaultRole: SsoRole; mfaPolicy: 'ask' | 'trust-idp' }
export type SamlVerdict = { ok: true; value: SamlInput } | { ok: false; message: string };

const isRole = (v: unknown): v is SsoRole => v === 'admin' || v === 'editor' || v === 'viewer';

/**
 * PUT {protocol: 'saml', provider, entityId, ssoUrl, certs[], metadataUrl?,
 * defaultRole, mfaPolicy}. `fake` is the in-process test IdP (entity ID and
 * sign-on address) while it runs, never in production: only its entity ID may
 * use its non-public sign-on address.
 */
export function readSamlConnection(body: unknown, fake: { entityId: string; ssoUrl: string } | null): SamlVerdict {
  const b = (body ?? {}) as Record<string, unknown>;
  const provider = b.provider ?? 'saml';
  if (!SAML_PROVIDER_LIST.includes(provider as SamlProvider)) return { ok: false, message: 'Choose Okta, Microsoft Entra ID, Google Workspace or another SAML provider.' };
  const entityId = typeof b.entityId === 'string' ? b.entityId.trim() : '';
  if (!entityId || entityId.length > 1024 || /\s/.test(entityId)) return { ok: false, message: 'Paste the identity provider\'s entity ID (issuer).' };
  const isFake = Boolean(fake && entityId === fake.entityId);
  const ssoUrl = readHttpsUrl(b.ssoUrl, isFake && fake ? fake.ssoUrl : null);
  if (!ssoUrl) return { ok: false, message: 'The sign-on URL must be an https address, like https://acme.okta.com/app/.../sso/saml.' };
  const raw = Array.isArray(b.certs) ? b.certs : [];
  if (!raw.length) return { ok: false, message: 'Add the identity provider\'s signing certificate.' };
  if (raw.length > SAML_MAX_CERTS) return { ok: false, message: `Up to ${SAML_MAX_CERTS} signing certificates at once. Remove an old one first.` };
  const certs = raw.map((c) => readCert(c));
  if (certs.some((c) => !c)) return { ok: false, message: 'A certificate is not a current X.509 RSA certificate of 2048 bits or more.' };
  const good = certs as CertInfo[];
  const metadataUrl = b.metadataUrl ? readHttpsUrl(b.metadataUrl, isFake && fake ? `${fake.entityId}/metadata` : null) : null;
  if (b.metadataUrl && !metadataUrl) return { ok: false, message: 'The metadata URL must be an https address.' };
  const defaultRole = b.defaultRole === undefined ? 'viewer' : b.defaultRole;
  if (!isRole(defaultRole)) return { ok: false, message: 'New people join as Admin, Editor or Viewer.' };
  const mfaPolicy = b.mfaPolicy === undefined ? 'ask' : b.mfaPolicy;
  if (mfaPolicy !== 'ask' && mfaPolicy !== 'trust-idp') return { ok: false, message: 'Choose how two-step sign-in works with SSO.' };
  return { ok: true, value: { provider: provider as SamlProvider, entityId, ssoUrl, certs: [...new Map(good.map((c) => [c.fingerprint, c])).values()], metadataUrl, defaultRole, mfaPolicy } };
}

/** Changing who is trusted (entity ID, sign-on address, protocol) needs a new test; a certificate rotation alone does not. */
export const samlNeedsRetest = (before: { protocol?: string; saml?: { entityId: string; ssoUrl: string } | null } | null, after: { entityId: string; ssoUrl: string }): boolean =>
  !before || before.protocol !== 'saml' || !before.saml || before.saml.entityId !== after.entityId || before.saml.ssoUrl !== after.ssoUrl;
