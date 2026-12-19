// Standalone check for the SAML and SCIM rules (utils/samlRules.ts, utils/scimRules.ts) and for
// @node-saml/node-saml itself on a wrapped response (no database, no network).
//
//   run (from backend/):  npx tsx src/utils/__checks__/saml-scim-rules.check.ts
//
// Asserts: a response is refused before verification for a DOCTYPE, an encrypted or second assertion,
// an assertion not directly under the Response, a signature elsewhere, SHA-1 or HMAC, a wrong
// Destination; Recipient and InResponseTo are read from the verified assertion; metadata and
// certificates are read strictly (RSA >= 2048, not expired); the person is read from Okta and Entra
// attribute names and MFA from the authentication context; SCIM filters, Okta and Entra PATCH shapes
// (Entra's "False"), group member changes; and the library alone, without Cue's structure check,
// still refuses a signature-wrapped response.

import { SAML, ValidateInResponseTo } from '@node-saml/node-saml';
import { makeTestCert } from '../../services/sso/fake/testCert';
import { confirmationRefusal, readCert, readIdpMetadata, readSamlConnection, responseRefusal, samlDidMfa, samlPerson } from '../samlRules';
import { boolish, looksLikeScimToken, newScimToken, readFilter, readGroupPatch, readPage, readUserBody, readUserPatch } from '../scimRules';
import { isOneMailbox } from '../authRules';
import { checkClaims, idpDidMfa } from '../ssoRules';

process.env.MONGODB_URI = 'mongodb://127.0.0.1:1/never-used' /* never backend/.env's dev database; port 1 refuses any stray connect */;
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';

type Fake = typeof import('../../services/sso/fake/fakeSaml');
let fake: Fake;
const fakeSamlResponse: Fake['fakeSamlResponse'] = (...a) => fake.fakeSamlResponse(...a);

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};

const ACS = 'https://api.cue.test/api/auth/sso/saml/0123456789abcdef01234567/acs';
const SP = ACS.replace(/acs$/, 'metadata');
const REQ = { id: '_req1', acs: ACS, sp: SP };

function structure(): void {
  const ok = fakeSamlResponse(REQ, { email: 'a@acme.io' });
  t('a signed fake response passes the structure check', responseRefusal(ok, ACS).ok);
  const why = (xml: string) => { const r = responseRefusal(xml, ACS); return r.ok ? 'ok' : r.reason; };
  t('DOCTYPE refused', why(`<!DOCTYPE x [<!ENTITY e "x">]>${ok}`) === 'xml');
  t('wrapped (second assertion) refused', why(fakeSamlResponse(REQ, { email: 'a@acme.io', tamper: 'wrap' })) === 'assertions');
  t('encrypted assertion refused', why(ok.replace('</samlp:Response>', '<saml:EncryptedAssertion/></samlp:Response>')) === 'encrypted');
  t('SHA-1 refused', why(fakeSamlResponse(REQ, { email: 'a@acme.io', tamper: 'sha1' })) === 'signature-algorithm');
  t('HMAC refused', why(ok.replace('xmldsig-more#rsa-sha256', 'xmldsig#hmac-sha1')) === 'signature-algorithm');
  t('wrong Destination refused', why(fakeSamlResponse(REQ, { email: 'a@acme.io', tamper: 'wrong-destination' })) === 'destination');
  t('a LogoutResponse root refused', why(ok.replace(/samlp:Response/g, 'samlp:LogoutResponse')) === 'root');
  const assertion = /<saml:Assertion[\s\S]*<\/saml:Assertion>/.exec(ok)?.[0] ?? '';
  t('Recipient + InResponseTo match', confirmationRefusal(assertion, ACS, '_req1').ok);
  const r1 = confirmationRefusal(assertion, ACS, '_other');
  t('another request id refused', !r1.ok && r1.reason === 'in-response-to');
  const r2 = confirmationRefusal(assertion, 'https://evil.test/acs', '_req1');
  t('another recipient refused', !r2.ok && r2.reason === 'recipient');
}

function metadata(): void {
  const c = makeTestCert('IdP');
  const body = c.certPem.replace(/-----(BEGIN|END) CERTIFICATE-----|\s+/g, '');
  const md = (cert: string) => `<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" entityID="http://www.okta.com/exk1"><md:IDPSSODescriptor><md:KeyDescriptor use="signing"><ds:KeyInfo><ds:X509Data><ds:X509Certificate>${cert}</ds:X509Certificate></ds:X509Data></ds:KeyInfo></md:KeyDescriptor><md:SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="https://acme.okta.com/app/x/sso/saml"/></md:IDPSSODescriptor></md:EntityDescriptor>`;
  const m = readIdpMetadata(md(body));
  t('metadata: entity, SSO URL and certificate read', m.ok && m.entityId === 'http://www.okta.com/exk1' && m.ssoUrl.startsWith('https://acme.okta.com/') && m.certs.length === 1);
  t('metadata: no certificate refused', !readIdpMetadata(md('')).ok);
  t('metadata: DOCTYPE refused', !readIdpMetadata(`<!DOCTYPE x>${md(body)}`).ok);
  t('certificate: PEM or bare base64', Boolean(readCert(c.certPem)) && readCert(body)?.fingerprint === readCert(c.certPem)?.fingerprint);
  t('certificate: expired refused', readCert(makeTestCert('Old', -1).certPem) === null);
  t('certificate: garbage refused', readCert('not a cert') === null);
  const v = readSamlConnection({ entityId: 'http://www.okta.com/exk1', ssoUrl: 'https://acme.okta.com/sso', certs: [c.certPem, c.certPem] }, null);
  t('connection: duplicates folded, defaults', v.ok && v.value.certs.length === 1 && v.value.defaultRole === 'viewer');
  t('connection: http sign-on URL refused', !readSamlConnection({ entityId: 'x', ssoUrl: 'http://acme.okta.com/sso', certs: [c.certPem] }, null).ok);
  t('connection: four certificates refused', !readSamlConnection({ entityId: 'x', ssoUrl: 'https://a.okta.com/s', certs: [c.certPem, makeTestCert('2').certPem, makeTestCert('3').certPem, makeTestCert('4').certPem] }, null).ok);
}

function person(): void {
  const okta = samlPerson({ nameID: '00u1', nameIDFormat: 'x', email: 'Ann@Acme.io', firstName: 'Ann', lastName: 'Lee' }, '<a/>');
  t('person: Okta attributes', okta.ok && okta.email === 'ann@acme.io' && okta.name === 'Ann Lee' && !okta.mfa);
  const entra = samlPerson({ nameID: 'abc', 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress': 'bo@acme.io', 'http://schemas.microsoft.com/claims/authnmethodsreferences': ['http://schemas.microsoft.com/claims/multipleauthn'] }, '<a/>');
  t('person: Entra claim names and MFA', entra.ok && entra.email === 'bo@acme.io' && entra.mfa);
  t('person: email NameID when no attribute', samlPerson({ nameID: 'c@acme.io', nameIDFormat: 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress' }, '<a/>').ok);
  t('person: no email refused', !samlPerson({ nameID: 'x' }, '<a/>').ok);
  // Security review 2026-12-17: one mailbox only, everywhere an identity provider or SCIM asserts an address.
  t('mailbox: one address passes', isOneMailbox('ann.lee+x@acme.io'));
  t('mailbox: lists, display names and invisible characters refused', ['a@b.io,c@d.io', 'a@b.io;c@d.io', 'Ann <a@b.io>', 'a b@c.io', 'a@b@c.io', 'a​@b.io', '@b.io', 'a@'].every((v) => !isOneMailbox(v)));
  t('person: a list as the email refused', !samlPerson({ nameID: 'x', email: 'ceo@victim.example,x@acme.io' }, '<a/>').ok);
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: 'https://i', aud: 'c', exp: now + 60, iat: now, nonce: 'n', sub: 's', email: 'ceo@victim.example,x@acme.io' };
  const oidc = checkClaims(claims, { issuer: 'https://i', clientId: 'c', nonce: 'n' }, now);
  t('oidc: a list as the email refused', !oidc.ok && oidc.reason === 'email');
  t('oidc: one address still passes', checkClaims({ ...claims, email: 'x@acme.io' }, { issuer: 'https://i', clientId: 'c', nonce: 'n' }, now).ok);
  t('mfa: "no-mfa" is not MFA', !samlDidMfa({ amr: 'urn:example:no-mfa' }, '<a/>'));
  t('mfa: REFEDS MFA profile is MFA', samlDidMfa({}, '<saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"><saml:AuthnContextClassRef>https://refeds.org/profile/mfa</saml:AuthnContextClassRef></saml:Assertion>'));
  // Security review 2026-12-17: one factor alone is not MFA, two kinds together are (SAML and OIDC share the rule).
  for (const one of ['otp', 'hwk', 'swk', 'fido', 'sms', 'fpt']) {
    t(`mfa: a lone "${one}" is one factor (SAML)`, !samlDidMfa({ amr: one }, '<a/>'));
    t(`mfa: a lone "${one}" is one factor (OIDC)`, !idpDidMfa({ amr: [one] }));
  }
  t('mfa: pwd + otp is MFA (SAML)', samlDidMfa({ amr: ['pwd', 'otp'] }, '<a/>'));
  t('mfa: pwd + hwk is MFA (OIDC)', idpDidMfa({ amr: ['pwd', 'hwk'] }));
  t('mfa: otp + swk (two of one kind) is not MFA', !idpDidMfa({ amr: ['otp', 'swk'] }));
  t('mfa: "constructor" / "__proto__" are not factors', !idpDidMfa({ amr: ['pwd', 'constructor'] }) && !idpDidMfa({ amr: ['constructor', '__proto__'] }));
  t('mfa: "mfa" on its own is MFA (OIDC)', idpDidMfa({ amr: ['mfa'] }));
  t('mfa: Entra multipleauthn is MFA', samlDidMfa({ 'http://schemas.microsoft.com/claims/authnmethodsreferences': ['http://schemas.microsoft.com/ws/2008/06/identity/authenticationmethod/password', 'http://schemas.microsoft.com/claims/multipleauthn'] }, '<a/>'));
  t('mfa: phishing-resistant is MFA', idpDidMfa({ acr: 'phr' }) && samlDidMfa({ amr: 'phishing-resistant' }, '<a/>'));
  t('mfa: Okta 2fa acr is MFA, "ifpossible" is not', idpDidMfa({ acr: 'urn:okta:loa:2fa:any' }) && !idpDidMfa({ acr: 'urn:okta:loa:2fa:any:ifpossible' }));
  t('mfa: password context is not MFA', !samlDidMfa({}, '<saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"><saml:AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport</saml:AuthnContextClassRef></saml:Assertion>'));
}

function scimShapes(): void {
  t('token format', looksLikeScimToken(newScimToken()) && !looksLikeScimToken('cue_live_x'));
  const f = readFilter('userName eq "a@acme.io"', ['userName']);
  t('filter: userName eq', f !== 'invalid' && f?.attr === 'userName' && f.value === 'a@acme.io');
  t('filter: other operators refused', readFilter('userName co "a"', ['userName']) === 'invalid' && readFilter('title eq "x"', ['userName']) === 'invalid');
  t('page: capped at 100', readPage({ startIndex: '0', count: '500' }).count === 100 && readPage({}).start === 1);
  t('Entra "False"', boolish('False') === false && boolish('True') === true && boolish('nope') === undefined);
  const entra = readUserPatch({ Operations: [{ op: 'Replace', path: 'active', value: 'False' }] });
  t('patch: Entra shape', entra.ok && entra.fields.active === false);
  const okta = readUserPatch({ Operations: [{ op: 'replace', value: { active: false, name: { givenName: 'X' } } }] });
  t('patch: Okta shape', okta.ok && okta.fields.active === false && okta.fields.givenName === 'X');
  t('patch: remove refused', !readUserPatch({ Operations: [{ op: 'remove', path: 'active' }] }).ok);
  t('patch: unknown attributes ignored', readUserPatch({ Operations: [{ op: 'replace', path: 'title', value: 'CEO' }] }).ok);
  const body = readUserBody({ emails: [{ value: 'B@acme.io', primary: 'true' }], active: 'True' });
  t('body: primary email as userName', body.userName === 'b@acme.io' && body.active === true);
  const g = readGroupPatch({ Operations: [{ op: 'add', path: 'members', value: [{ value: 'u1' }] }, { op: 'remove', path: 'members[value eq "u2"]' }] });
  t('group patch: add and remove', g.ok && g.add[0] === 'u1' && g.remove[0] === 'u2');
  t('group patch: rename refused', !readGroupPatch({ Operations: [{ op: 'replace', path: 'displayName', value: 'x' }] }).ok);
}

/** The library alone (Cue's structure check skipped) still refuses signature wrapping. */
async function libraryWrap(): Promise<void> {
  const { fakeSamlCert } = fake;
  const wrapped = fakeSamlResponse(REQ, { email: 'a@acme.io', tamper: 'wrap' });
  const saml = new SAML({
    issuer: SP, callbackUrl: ACS, audience: SP, idpCert: fakeSamlCert().certPem, idpIssuer: 'https://fake-saml.cue.test',
    wantAssertionsSigned: false, wantAuthnResponseSigned: false, validateInResponseTo: ValidateInResponseTo.never, rejectReplayedAssertions: false,
  });
  let refused = false;
  try { await saml.validatePostResponseAsync({ SAMLResponse: Buffer.from(wrapped).toString('base64') }); } catch { refused = true; }
  t('library: a wrapped response is refused by node-saml too', refused);
  let good = false;
  try { good = Boolean((await saml.validatePostResponseAsync({ SAMLResponse: Buffer.from(fakeSamlResponse(REQ, { email: 'a@acme.io' })).toString('base64') })).profile); } catch { good = false; }
  t('library: the same response unwrapped verifies', good);
}

async function main(): Promise<void> {
  fake = await import('../../services/sso/fake/fakeSaml');
  structure();
  metadata();
  person();
  scimShapes();
  await libraryWrap();
  process.stdout.write(`${failed ? 'FAILED' : 'all passed'} (${failed} failed)\n`);
  process.exit(failed ? 1 : 0);
}

void main();
