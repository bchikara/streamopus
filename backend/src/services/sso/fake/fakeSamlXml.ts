import crypto from 'node:crypto';

/**
 * TEST ONLY: the XML of the fake SAML IdP's response (fakeSaml.ts signs it).
 * Tampers, each refused by Cue: unsigned, bad-signature (another key),
 * sha1, wrap (XML signature wrapping), wrong-audience, wrong-recipient,
 * wrong-destination, wrong-issuer, wrong-in-response-to, expired,
 * not-yet-valid. Not tampers: sign-response (the Response is signed instead
 * of the Assertion), reuse-id (a fixed assertion ID, to prove the replay
 * cache), mfa (an MFA authentication context).
 */

export type SamlTamper = 'unsigned' | 'bad-signature' | 'sha1' | 'wrap' | 'wrong-audience' | 'wrong-recipient' | 'wrong-destination' | 'wrong-issuer'
  | 'wrong-in-response-to' | 'expired' | 'not-yet-valid' | 'sign-response' | 'reuse-id';
export interface FakeSamlUser { email?: string; name?: string; nameId?: string; mfa?: boolean; tamper?: SamlTamper; evilEmail?: string }

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const at = (offsetMs: number): string => new Date(Date.now() + offsetMs).toISOString().replace(/\.\d{3}Z$/, 'Z');
const newId = (): string => `_${crypto.randomBytes(16).toString('hex')}`;
const NS = 'xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"';

interface Req { id: string; acs: string; sp: string; entity: string }

function assertion(r: Req, u: FakeSamlUser, o: { id: string; email: string; nameId: string }): string {
  const t = u.tamper;
  const issued = t === 'expired' ? -3_600_000 : 0;
  const notBefore = t === 'not-yet-valid' ? at(30 * 60_000) : at(issued - 60_000);
  const notAfter = t === 'expired' ? at(-30 * 60_000) : at(5 * 60_000);
  const recipient = t === 'wrong-recipient' ? 'https://evil.test/acs' : r.acs;
  const audience = t === 'wrong-audience' ? 'https://evil.test/sp' : r.sp;
  const irt = t === 'wrong-in-response-to' ? newId() : r.id;
  const ctx = u.mfa ? 'http://schemas.microsoft.com/claims/multipleauthn' : 'urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport';
  const [given, ...rest] = (u.name ?? o.email.split('@')[0]).split(' ');
  const attr = (n: string, v: string) => `<saml:Attribute Name="${n}"><saml:AttributeValue>${esc(v)}</saml:AttributeValue></saml:Attribute>`;
  return `<saml:Assertion ${NS} ID="${o.id}" Version="2.0" IssueInstant="${at(issued)}">`
    + `<saml:Issuer>${esc(t === 'wrong-issuer' ? 'https://evil-idp.test' : r.entity)}</saml:Issuer>`
    + `<saml:Subject><saml:NameID Format="urn:oasis:names:tc:SAML:2.0:nameid-format:persistent">${esc(o.nameId)}</saml:NameID>`
    + `<saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData InResponseTo="${irt}" NotOnOrAfter="${notAfter}" Recipient="${esc(recipient)}"/></saml:SubjectConfirmation></saml:Subject>`
    + `<saml:Conditions NotBefore="${notBefore}" NotOnOrAfter="${notAfter}"><saml:AudienceRestriction><saml:Audience>${esc(audience)}</saml:Audience></saml:AudienceRestriction></saml:Conditions>`
    + `<saml:AuthnStatement AuthnInstant="${at(issued)}" SessionIndex="${newId()}"><saml:AuthnContext><saml:AuthnContextClassRef>${ctx}</saml:AuthnContextClassRef></saml:AuthnContext></saml:AuthnStatement>`
    + `<saml:AttributeStatement>${attr('email', o.email)}${attr('firstName', given ?? '')}${attr('lastName', rest.join(' '))}</saml:AttributeStatement>`
    + '</saml:Assertion>';
}

/** The unsigned response, and for `wrap` the attacker's assertion (same ID, another person). */
export function buildResponse(r: Req, u: FakeSamlUser): { response: string; evilAssertion: string } {
  const email = (u.email ?? 'someone@example.org').toLowerCase();
  const nameId = u.nameId ?? `fake-saml-${crypto.createHash('sha256').update(email).digest('hex').slice(0, 16)}`;
  const id = u.tamper === 'reuse-id' ? '_fixed-assertion-id-for-replay' : newId();
  const destination = u.tamper === 'wrong-destination' ? 'https://evil.test/acs' : r.acs;
  const a = assertion(r, u, { id, email, nameId });
  const evilEmail = (u.evilEmail ?? 'victim@elsewhere.io').toLowerCase();
  const evil = assertion(r, { ...u, tamper: undefined }, { id, email: evilEmail, nameId: `evil-${evilEmail}` });
  const response = `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" ${NS} ID="${newId()}" Version="2.0" IssueInstant="${at(0)}" Destination="${esc(destination)}" InResponseTo="${r.id}">`
    + `<saml:Issuer>${esc(r.entity)}</saml:Issuer><samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>`
    + `${a}</samlp:Response>`;
  return { response, evilAssertion: evil };
}
