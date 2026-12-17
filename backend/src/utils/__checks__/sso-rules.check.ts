// Standalone check for the single sign-on and audit log rules (utils/ssoRules.ts, utils/auditRules.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/sso-rules.check.ts
//
// Asserts: domains are read strictly and shared mail domains cannot be claimed; the TXT proof must be
// exact; connection settings refuse http issuers, Entra's shared issuers and a missing secret; every ID
// token claim check (issuer, audience, azp, expiry, age, nonce, subject, verified email); Google needs
// `hd`; MFA is read from amr/acr; an account is linked or made only on a domain this workspace verified;
// only the owner keeps password sign-in when SSO is required; the audit window follows the plan and the
// CSV defuses formulas; sign-ins and SSO lines are audit-only.

import { AUDIT_DAYS, auditCsv, auditWindowStart, MAX_EXPORT_ROWS } from '../auditRules';
import { AUDIT_ONLY_TYPES, activityFilter, isAuditOnly, parseActivityQuery, typeOf } from '../activityRules';
import {
  checkClaims, emailDomain, googleHostedDomainOk, idpDidMfa, isClaimableDomain, needsRetest, nonSsoAllowed, pkceChallenge,
  readConnection, readDomain, readIssuer, ssoAccountDecision, TXT_NAME, txtProves, txtValue,
} from '../ssoRules';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};

// ---- Domains
t('domain read from forms people type', readDomain('@Acme.COM') === 'acme.com' && readDomain('https://acme.com/') === 'acme.com' && readDomain(' sub.acme.co.uk. ') === 'sub.acme.co.uk');
t('not a domain', [null, '', 'acme', '-acme.com', 'acme..com', 'a_b.com', 'acme.c0m', 'x'.repeat(64) + '.com'].every((v) => readDomain(v) === null));
t('shared mail domains cannot be claimed', !isClaimableDomain('gmail.com') && !isClaimableDomain('outlook.com') && !isClaimableDomain('acme.test') && isClaimableDomain('acme.com'));
t('TXT name and value', TXT_NAME('acme.com') === '_cue-verification.acme.com' && txtValue('abc') === 'cue-verification=abc');
t('TXT proof: exact value, chunks joined', txtProves([['other'], ['cue-verification=', 'abc']], 'abc') && !txtProves([['cue-verification=abcd']], 'abc') && !txtProves([], 'abc'));
t('email domain', emailDomain('Bob@Acme.com') === 'acme.com' && emailDomain('bob') === null && emailDomain(5) === null);

// ---- Connection settings
const FAKE = 'https://fake-idp.cue.test';
t('issuer must be https', readIssuer('http://acme.okta.com', 'okta', null) === null && readIssuer('https://acme.okta.com/', 'okta', null) === 'https://acme.okta.com');
t('issuer: no query, port or credentials', readIssuer('https://a.okta.com?x=1', 'okta', null) === null && readIssuer('https://a.okta.com:8443', 'okta', null) === null && readIssuer('https://u:p@a.okta.com', 'okta', null) === null);
t('Entra: shared issuers refused', readIssuer('https://login.microsoftonline.com/common/v2.0', 'entra', null) === null && readIssuer('https://login.microsoftonline.com/organizations/v2.0', 'entra', null) === null && readIssuer('https://login.microsoftonline.com/1111-2222/v2.0', 'entra', null) !== null);
t('Google: fixed issuer', readIssuer('', 'google', null) === 'https://accounts.google.com' && readIssuer('https://evil.test', 'google', null) === null);
t('fake issuer only while the fake runs', readIssuer(FAKE, 'oidc', null) === null && readIssuer(FAKE, 'oidc', FAKE) === FAKE);
const good = { provider: 'okta', issuer: 'https://acme.okta.com', clientId: 'abc', clientSecret: 's', defaultRole: 'editor', mfaPolicy: 'trust-idp' };
t('connection read', readConnection(good, false, null).ok);
t('connection: secret needed the first time only', !readConnection({ ...good, clientSecret: '' }, false, null).ok && readConnection({ ...good, clientSecret: '' }, true, null).ok);
t('connection: never the owner role', !readConnection({ ...good, defaultRole: 'owner' }, false, null).ok);
t('connection: unknown provider', !readConnection({ ...good, provider: 'saml' }, false, null).ok);
t('retest after a new issuer, client or secret', needsRetest({ issuer: 'a', clientId: 'b' }, { issuer: 'a', clientId: 'b' }) === false && needsRetest({ issuer: 'a', clientId: 'b' }, { issuer: 'x', clientId: 'b' }) && needsRetest({ issuer: 'a', clientId: 'b' }, { issuer: 'a', clientId: 'b', clientSecret: 'n' }));

// ---- ID token claims
const now = 1_800_000_000;
const want = { issuer: 'https://idp', clientId: 'cue', nonce: 'n1' };
const base = { iss: 'https://idp', aud: 'cue', exp: now + 300, iat: now, nonce: 'n1', sub: 's1', email: 'Bob@Acme.com', email_verified: true };
const reason = (c: Record<string, unknown>) => { const v = checkClaims(c, want, now); return v.ok ? 'ok' : v.reason; };
t('claims: good token', reason(base) === 'ok' && (checkClaims(base, want, now) as { email: string }).email === 'bob@acme.com');
t('claims: issuer', reason({ ...base, iss: 'https://other' }) === 'issuer');
t('claims: audience', reason({ ...base, aud: 'other' }) === 'audience');
t('claims: several audiences need azp = us', reason({ ...base, aud: ['cue', 'x'] }) === 'azp' && reason({ ...base, aud: ['cue', 'x'], azp: 'cue' }) === 'ok' && reason({ ...base, azp: 'x' }) === 'azp');
t('claims: expired', reason({ ...base, exp: now - 120 }) === 'expired' && reason({ ...base, exp: now - 30 }) === 'ok');
t('claims: issued in the future or long ago', reason({ ...base, iat: now + 300 }) === 'iat' && reason({ ...base, iat: now - 3600 }) === 'iat');
t('claims: nonce', reason({ ...base, nonce: 'n2' }) === 'nonce' && reason({ ...base, nonce: undefined }) === 'nonce');
t('claims: subject and email', reason({ ...base, sub: '' }) === 'sub' && reason({ ...base, email: 'nope' }) === 'email');
t('claims: unverified email refused', reason({ ...base, email_verified: false }) === 'email-unverified' && reason({ ...base, email_verified: undefined }) === 'ok');
t('Google needs hd = the domain', !googleHostedDomainOk('google', {}, 'a@acme.com') && !googleHostedDomainOk('google', { hd: 'other.com' }, 'a@acme.com') && googleHostedDomainOk('google', { hd: 'acme.com' }, 'a@acme.com') && googleHostedDomainOk('okta', {}, 'a@acme.com'));
// A lone second factor (otp) is one factor; with a password it is MFA (security review 2026-12-17).
t('MFA from amr', idpDidMfa({ amr: ['pwd', 'mfa'] }) && idpDidMfa({ amr: ['pwd', 'otp'] }) && !idpDidMfa({ amr: ['otp'] }) && !idpDidMfa({ amr: ['pwd'] }) && !idpDidMfa({}));
t('MFA from acr', idpDidMfa({ acr: 'http://schemas.openid.net/pape/policies/2007/06/multi-factor' }) && !idpDidMfa({ acr: '1' }));
t('PKCE S256 (RFC 7636 appendix B)', pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk') === 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');

// ---- Accounts
t('linked identity signs in', ssoAccountDecision({ byIdentity: { provider: 'local' }, byEmail: null, domainVerifiedHere: false }).action === 'signin');
t('no verified domain: never linked or made', ssoAccountDecision({ byIdentity: null, byEmail: { provider: 'local', emailVerified: true }, domainVerifiedHere: false }).action === 'refuse' && ssoAccountDecision({ byIdentity: null, byEmail: null, domainVerifiedHere: false }).action === 'refuse');
t('verified domain: new account', ssoAccountDecision({ byIdentity: null, byEmail: null, domainVerifiedHere: true }).action === 'create');
const link = ssoAccountDecision({ byIdentity: null, byEmail: { provider: 'local', emailVerified: false }, domainVerifiedHere: true });
t('verified domain: unverified account linked, password dropped', link.action === 'link' && link.dropPassword);
t('guests never', ssoAccountDecision({ byIdentity: null, byEmail: { provider: 'guest', emailVerified: true }, domainVerifiedHere: true }).action === 'refuse');

// ---- Require SSO
t('not required: any method', nonSsoAllowed({ required: null, userId: 'u', method: 'google' }).ok);
t('required: members refused', !nonSsoAllowed({ required: { ownerId: 'o' }, userId: 'u', method: 'password' }).ok);
const glass = nonSsoAllowed({ required: { ownerId: 'o' }, userId: 'o', method: 'password' });
t('required: owner keeps password (break-glass)', glass.ok && glass.breakGlass && nonSsoAllowed({ required: { ownerId: 'o' }, userId: 'o', method: 'email-link' }).ok);
t('required: owner cannot use Google or GitHub', !nonSsoAllowed({ required: { ownerId: 'o' }, userId: 'o', method: 'google' }).ok);

// ---- Audit log
const nowD = new Date('2026-12-11T00:00:00Z');
t('plan windows', AUDIT_DAYS.free === 7 && AUDIT_DAYS.business === 365 && auditWindowStart('pro', nowD).toISOString() === '2026-09-12T00:00:00.000Z');
t('sign-ins, two-step, SSO and billing are audit-only', isAuditOnly('account.signed_in') && isAuditOnly('two_step.enabled') && isAuditOnly('sso.enabled') && isAuditOnly('billing.checkout') && !isAuditOnly('member.role_changed') && AUDIT_ONLY_TYPES.length === 2);
t('new types', typeOf('connection.added') === 'connection' && typeOf('brand_kit.changed') === 'brand' && typeOf('autopilot.on') === 'publishing' && typeOf('content_export.requested') === 'export');
const id = (s: string) => s;
const members = activityFilter({ workspaceId: 'w' }, { ...parseActivityQuery({}), exclude: AUDIT_ONLY_TYPES }, id) as { action?: { $nin?: string[] } };
t('members\' filter leaves audit-only actions out', Boolean(members.action?.$nin?.includes('account.signed_in')) && !members.action?.$nin?.includes('member.role_changed'));
const asked = activityFilter({ workspaceId: 'w' }, { ...parseActivityQuery({ type: 'security' }), exclude: AUDIT_ONLY_TYPES }, id) as { action?: { $in?: string[] } };
t('members asking for an audit-only type get nothing', Array.isArray(asked.action?.$in) && asked.action?.$in?.length === 0);
const since = new Date('2026-12-01T00:00:00Z');
const win = activityFilter({ workspaceId: 'w' }, { ...parseActivityQuery({ from: '2026-01-01' }), since }, id) as { at?: { $gte?: Date } };
t('the plan window wins over an older from', win.at?.$gte?.getTime() === since.getTime());
const csv = auditCsv([{ at: '2026-12-11T00:00:00.000Z', actor: '=HYPERLINK("x")', action: 'member.role_changed', targetKind: 'member', targetName: 'Sam', detail: 'editor', count: 1, country: 'DE', device: 'Chrome on macOS' }], true);
t('CSV: header, formula defused, truncation note', csv.includes('Time (UTC),Person,Action') && csv.includes('"\'=HYPERLINK(""x"")"') && csv.includes(`Stopped at ${MAX_EXPORT_ROWS} rows`));

process.stdout.write(failed ? `${failed} failed\n` : 'all passed\n');
process.exit(failed ? 1 : 0);
