import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { Router, type Request, type Response } from 'express';
import { SignedXml } from 'xml-crypto';
import { env } from '../../../config/env';
import { parseXml, SAML_NS } from '../../../utils/samlRules';
import { setLocalIdp, type IdpAnswer, type IdpRequest } from '../idpHttp';
import { makeTestCert, type TestCert } from './testCert';
import { buildResponse, type FakeSamlUser } from './fakeSamlXml';

/**
 * TEST ONLY: a SAML 2.0 identity provider inside the API (SSO_FAKE_IDP, never
 * in production; config/envGroups/sso.ts forces it off there and server.ts
 * mounts it only outside production). Its signing key and certificate are
 * made at start (testCert.ts), never stored.
 *
 * GET /api/dev/fake-saml/sso?SAMLRequest=... (HTTP-Redirect binding) reads
 * the AuthnRequest (ID, ACS, SP entity ID), signs a response for the next
 * person and shows a page that posts it to the ACS (HTTP-POST binding).
 * POST /api/dev/fake-saml/next {email, name?, nameId?, mfa?, tamper?} picks
 * who signs in next; `tamper` makes a broken response so the checks prove
 * each is refused (fakeSamlXml.ts lists them). Metadata: GET .../metadata,
 * and https://fake-saml.cue.test/metadata through idpHttp.
 */

export const FAKE_SAML_ENTITY = 'https://fake-saml.cue.test';

let cert: TestCert | null = null;
let other: TestCert | null = null;
/** Made on first use, so nothing is generated unless the fake runs. */
export const fakeSamlCert = (): TestCert => (cert ??= makeTestCert('Cue fake SAML IdP (test only)'));
const otherCert = (): TestCert => (other ??= makeTestCert('Someone else'));
let next: FakeSamlUser = {};
let lastResponse = '';

const apiBase = (): string => env.PUBLIC_API_URL || 'https://localhost:8000';
const ssoUrl = (): string => `${apiBase()}/api/dev/fake-saml/sso`;
const on = (): boolean => env.SSO_FAKE_IDP && env.NODE_ENV !== 'production';

/** The entity ID and sign-on URL a connection may use only while the fake runs. */
export const fakeSamlAllowed = (): { entityId: string; ssoUrl: string } | null => (on() ? { entityId: FAKE_SAML_ENTITY, ssoUrl: ssoUrl() } : null);

export function fakeSamlMetadata(): string {
  const body = fakeSamlCert().certPem.replace(/-----(BEGIN|END) CERTIFICATE-----|\s+/g, '');
  return `<?xml version="1.0"?><md:EntityDescriptor xmlns:md="${SAML_NS.md}" xmlns:ds="${SAML_NS.dsig}" entityID="${FAKE_SAML_ENTITY}">`
    + '<md:IDPSSODescriptor protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">'
    + `<md:KeyDescriptor use="signing"><ds:KeyInfo><ds:X509Data><ds:X509Certificate>${body}</ds:X509Certificate></ds:X509Data></ds:KeyInfo></md:KeyDescriptor>`
    + `<md:SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="${ssoUrl()}"/>`
    + '</md:IDPSSODescriptor></md:EntityDescriptor>';
}

interface AuthnRequest { id: string; acs: string; sp: string }

function readRequest(raw: unknown): AuthnRequest | null {
  if (typeof raw !== 'string' || raw.length > 20_000) return null;
  try {
    const doc = parseXml(zlib.inflateRawSync(Buffer.from(raw, 'base64')).toString('utf8'));
    const root = doc?.documentElement;
    if (!root || root.localName !== 'AuthnRequest') return null;
    const sp = (root.getElementsByTagNameNS(SAML_NS.assertion, 'Issuer')[0]?.textContent ?? '').trim();
    const acs = root.getAttribute('AssertionConsumerServiceURL') ?? '';
    const prefix = `${apiBase()}/api/auth/sso/saml/`;
    if (!acs.startsWith(prefix) || !acs.endsWith('/acs') || sp !== acs.replace(/\/acs$/, '/metadata')) return null;
    return { id: root.getAttribute('ID') ?? '', acs, sp };
  } catch {
    return null;
  }
}

const sign = (xml: string, key: string, publicCert: string, where: 'assertion' | 'response', sha1 = false): string => {
  const sig = new SignedXml({
    privateKey: key, publicCert,
    signatureAlgorithm: sha1 ? 'http://www.w3.org/2000/09/xmldsig#rsa-sha1' : 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256',
    canonicalizationAlgorithm: 'http://www.w3.org/2001/10/xml-exc-c14n#',
  });
  const target = where === 'assertion' ? "//*[local-name(.)='Assertion']" : "/*[local-name(.)='Response']";
  sig.addReference({ xpath: target, digestAlgorithm: sha1 ? 'http://www.w3.org/2000/09/xmldsig#sha1' : 'http://www.w3.org/2001/04/xmlenc#sha256', transforms: ['http://www.w3.org/2000/09/xmldsig#enveloped-signature', 'http://www.w3.org/2001/10/xml-exc-c14n#'] });
  sig.computeSignature(xml, { location: { reference: `${target}/*[local-name(.)='Issuer']`, action: 'after' } });
  return sig.getSignedXml();
};

/** The signed (or deliberately broken) response for this request. */
export function fakeSamlResponse(req: AuthnRequest, user: FakeSamlUser): string {
  const t = user.tamper;
  const parts = buildResponse({ ...req, entity: FAKE_SAML_ENTITY }, user);
  if (t === 'unsigned') return parts.response;
  const c = t === 'bad-signature' ? otherCert() : fakeSamlCert();
  // A bad signature still carries Cue's trusted certificate in KeyInfo: only the configured certificate may verify.
  const signed = sign(parts.response, c.keyPem, fakeSamlCert().certPem, t === 'sign-response' ? 'response' : 'assertion', t === 'sha1');
  if (t !== 'wrap') return signed;
  // Signature wrapping: the genuinely signed assertion hidden in Extensions, an unsigned one with the same ID read instead.
  const signedAssertion = /<saml:Assertion[\s\S]*<\/saml:Assertion>/.exec(signed)?.[0] ?? '';
  return signed.replace(signedAssertion, `<samlp:Extensions>${signedAssertion}</samlp:Extensions>${parts.evilAssertion}`);
}

function page(res: Response, acs: string, samlResponse: string): void {
  const nonce = crypto.randomBytes(16).toString('base64');
  // form-action also covers where the ACS redirects (the app's /sso/callback), or the browser stops the post.
  const front = new URL(env.FRONTEND_URL.split(',')[0].trim()).origin;
  res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; form-action ${new URL(acs).origin} ${front}`);
  res.type('html').send(`<!doctype html><html><head><meta charset="utf-8"><title>Fake SAML IdP</title></head><body>`
    + `<form id="f" method="post" action="${acs}"><input type="hidden" name="SAMLResponse" value="${samlResponse}"><button type="submit">Continue to Cue</button></form>`
    + `<script nonce="${nonce}">document.getElementById('f').submit();</script></body></html>`);
}

function sso(req: Request, res: Response): void {
  const r = readRequest(req.query.SAMLRequest);
  if (!r) { res.status(400).send('Not an AuthnRequest from this Cue.'); return; }
  const user = next;
  next = {};
  lastResponse = Buffer.from(fakeSamlResponse(r, user)).toString('base64');
  page(res, r.acs, lastResponse);
}

async function local(r: IdpRequest): Promise<IdpAnswer> {
  if (r.method === 'GET' && r.url === `${FAKE_SAML_ENTITY}/metadata`) { const text = fakeSamlMetadata(); return { status: 200, json: null, text }; }
  return { status: 404, json: null, text: '' };
}

/** The dev router. Null unless SSO_FAKE_IDP is on (never in production). */
export function fakeSamlRouter(): Router | null {
  if (!on()) return null;
  setLocalIdp(FAKE_SAML_ENTITY, local);
  const router = Router();
  router.get('/sso', sso);
  router.get('/metadata', (_req, res) => { res.type('application/samlmetadata+xml').send(fakeSamlMetadata()); });
  router.get('/last', (_req, res) => { res.json({ SAMLResponse: lastResponse }); });
  router.post('/next', (req, res) => { next = (req.body ?? {}) as FakeSamlUser; res.json({ success: true }); });
  return router;
}
