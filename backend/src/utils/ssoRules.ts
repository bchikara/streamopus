import crypto from 'node:crypto';
import { isOneMailbox } from './authRules';

/**
 * Workspace single sign-on (adv-sso), the rules only (no database, no
 * network): domains and their DNS proof, what a connection's settings may be,
 * the checks on an ID token's claims, whether the provider did MFA, which
 * account a sign-in lands in, and who may still use a password when a domain
 * requires SSO. services/sso/ applies them; __checks__/sso-rules.check.ts pins them.
 *
 * Patterns: WorkOS's Admin Portal and Okta's app setup (copy the redirect
 * address, paste issuer + client id + secret, test, then turn on), Slack's,
 * Notion's and Linear's domain verification by a TXT record, GitHub's
 * "Require SAML SSO" with an owner kept able to recover, Slack's
 * just-in-time members with a default role.
 */

export type SsoProvider = 'okta' | 'entra' | 'google' | 'oidc';
export type SsoRole = 'admin' | 'editor' | 'viewer';

// ---- Domains -------------------------------------------------------------

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;

/** A domain as typed ("Acme.com", "@acme.com", "https://acme.com/") to its plain form, or null when it is not one. */
export function readDomain(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const d = raw.trim().toLowerCase().replace(/^@/, '').replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/\.$/, '');
  if (d.length < 3 || d.length > 253) return null;
  const labels = d.split('.');
  if (labels.length < 2 || !labels.every((l) => LABEL.test(l))) return null;
  if (!/^[a-z]{2,63}$/.test(labels[labels.length - 1]) && !/^xn--[a-z0-9-]+$/.test(labels[labels.length - 1])) return null;
  return d;
}

/**
 * Domains nobody may claim: shared mail providers (anyone can have an
 * address there) and test domains. Claiming gmail.com would let one
 * workspace capture every Gmail user who signs in.
 */
const SHARED = new Set([
  'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'yahoo.com', 'icloud.com', 'me.com', 'mac.com',
  'aol.com', 'proton.me', 'protonmail.com', 'gmx.com', 'gmx.net', 'mail.com', 'yandex.com', 'yandex.ru', 'zoho.com', 'fastmail.com', 'hey.com', 'qq.com', '163.com',
]);
export const isClaimableDomain = (d: string): boolean => !SHARED.has(d) && !/\.(test|invalid|localhost|example)$/.test(d) && d !== 'example.com';

/** The TXT record to publish: name and value. */
export const TXT_NAME = (domain: string): string => `_cue-verification.${domain}`;
export const txtValue = (token: string): string => `cue-verification=${token}`;
export const newDomainToken = (): string => crypto.randomBytes(18).toString('base64url');

/** Whether any of the TXT strings found proves the domain (each record's chunks joined, as DNS splits long values). */
export function txtProves(records: string[][], token: string): boolean {
  const want = txtValue(token);
  return records.some((chunks) => chunks.join('').trim() === want);
}

/** The domain of an address, lower case, or null. */
export function emailDomain(email: unknown): string | null {
  if (typeof email !== 'string') return null;
  const at = email.lastIndexOf('@');
  return at > 0 ? readDomain(email.slice(at + 1)) : null;
}

// ---- Connection settings --------------------------------------------------

export const SSO_PROVIDER_LIST: readonly SsoProvider[] = ['okta', 'entra', 'google', 'oidc'];
const isProvider = (v: unknown): v is SsoProvider => typeof v === 'string' && (SSO_PROVIDER_LIST as readonly string[]).includes(v);
const isRole = (v: unknown): v is SsoRole => v === 'admin' || v === 'editor' || v === 'viewer';

export interface ConnectionInput { provider: SsoProvider; issuer: string; clientId: string; clientSecret?: string; defaultRole: SsoRole; mfaPolicy: 'ask' | 'trust-idp' }
export type ConnectionVerdict = { ok: true; value: ConnectionInput } | { ok: false; message: string };

/**
 * An issuer must be an https address without query or fragment (OpenID
 * Connect Discovery 4.1). `allowHttpLoopback` lets the in-process fake run in
 * checks; never in production (services/sso/fake/). Google's is fixed.
 */
export function readIssuer(raw: unknown, provider: SsoProvider, allowFakeIssuer: string | null): string | null {
  if (typeof raw !== 'string' || raw.length > 300) return null;
  const v = raw.trim().replace(/\/+$/, '');
  if (provider === 'google') return v === '' || v === 'https://accounts.google.com' ? 'https://accounts.google.com' : null;
  if (allowFakeIssuer && v === allowFakeIssuer) return v;
  let u: URL;
  try { u = new URL(v); } catch { return null; }
  if (u.protocol !== 'https:' || u.search || u.hash || u.username || u.password || u.port) return null;
  if (/\.(test|invalid|localhost|local|internal)$/i.test(u.hostname) || !u.hostname.includes('.')) return null;
  // Entra's "common" and "organizations" issuers belong to every tenant: one tenant's own issuer only.
  if (provider === 'entra' && /\/(common|organizations|consumers)(\/|$)/i.test(u.pathname)) return null;
  return v;
}

export function readConnection(body: unknown, hasSecret: boolean, fakeIssuer: string | null): ConnectionVerdict {
  const b = (body ?? {}) as Record<string, unknown>;
  if (!isProvider(b.provider)) return { ok: false, message: 'Choose Okta, Microsoft Entra ID, Google Workspace or another OpenID Connect provider.' };
  const issuer = readIssuer(b.issuer ?? '', b.provider, fakeIssuer);
  if (!issuer) return { ok: false, message: b.provider === 'entra' ? 'Use your tenant\'s issuer, https://login.microsoftonline.com/<tenant id>/v2.0.' : 'The issuer must be an https address, like https://acme.okta.com.' };
  const clientId = typeof b.clientId === 'string' ? b.clientId.trim() : '';
  if (!clientId || clientId.length > 300 || /\s/.test(clientId)) return { ok: false, message: 'Paste the client ID from your provider.' };
  const secret = typeof b.clientSecret === 'string' ? b.clientSecret.trim() : '';
  if (secret.length > 500) return { ok: false, message: 'That client secret is too long.' };
  if (!secret && !hasSecret) return { ok: false, message: 'Paste the client secret from your provider.' };
  const defaultRole = b.defaultRole === undefined ? 'viewer' : b.defaultRole;
  if (!isRole(defaultRole)) return { ok: false, message: 'New people join as Admin, Editor or Viewer.' };
  const mfaPolicy = b.mfaPolicy === undefined ? 'ask' : b.mfaPolicy;
  if (mfaPolicy !== 'ask' && mfaPolicy !== 'trust-idp') return { ok: false, message: 'Choose how two-step sign-in works with SSO.' };
  return { ok: true, value: { provider: b.provider, issuer, clientId, ...(secret ? { clientSecret: secret } : {}), defaultRole, mfaPolicy } };
}

/** Changing who the workspace trusts (issuer or client) needs a new test before SSO can be on again. */
export const needsRetest = (before: { issuer: string; clientId: string } | null, after: { issuer: string; clientId: string; clientSecret?: string }): boolean =>
  !before || before.issuer !== after.issuer || before.clientId !== after.clientId || Boolean(after.clientSecret);

// ---- ID token claims ------------------------------------------------------

export const ALLOWED_ALGS = ['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384'] as const;
export const CLOCK_SKEW_S = 60;
/** Longest an ID token may claim to live; a provider minting day-long tokens still has to be fresh at the callback. */
export const MAX_TOKEN_AGE_S = 10 * 60;

export interface Claims { [k: string]: unknown }

const eqConst = (a: string, b: string): boolean => {
  const x = Buffer.from(a); const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

export type ClaimVerdict = { ok: true; sub: string; email: string; name: string } | { ok: false; reason: string };

/**
 * The checks after the signature (OpenID Connect Core 3.1.3.7): issuer is
 * exactly the connection's, audience holds our client id (and azp is it when
 * there are several), the token is current and recent, the nonce is the one
 * we sent, and it names a subject and an email.
 */
export function checkClaims(c: Claims, want: { issuer: string; clientId: string; nonce: string }, nowS: number): ClaimVerdict {
  if (c.iss !== want.issuer) return { ok: false, reason: 'issuer' };
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
  if (!aud.includes(want.clientId)) return { ok: false, reason: 'audience' };
  if (aud.length > 1 && c.azp !== want.clientId) return { ok: false, reason: 'azp' };
  if (c.azp !== undefined && c.azp !== want.clientId) return { ok: false, reason: 'azp' };
  if (typeof c.exp !== 'number' || c.exp + CLOCK_SKEW_S < nowS) return { ok: false, reason: 'expired' };
  if (typeof c.iat !== 'number' || c.iat - CLOCK_SKEW_S > nowS || nowS - c.iat > MAX_TOKEN_AGE_S + CLOCK_SKEW_S) return { ok: false, reason: 'iat' };
  if (typeof c.nbf === 'number' && c.nbf - CLOCK_SKEW_S > nowS) return { ok: false, reason: 'nbf' };
  if (typeof c.nonce !== 'string' || !eqConst(c.nonce, want.nonce)) return { ok: false, reason: 'nonce' };
  if (typeof c.sub !== 'string' || !c.sub || c.sub.length > 255) return { ok: false, reason: 'sub' };
  if (typeof c.email !== 'string' || !emailDomain(c.email) || !isOneMailbox(c.email.trim())) return { ok: false, reason: 'email' };
  if (c.email_verified === false || c.email_verified === 'false') return { ok: false, reason: 'email-unverified' };
  const name = typeof c.name === 'string' ? c.name.slice(0, 80) : '';
  return { ok: true, sub: c.sub, email: c.email.trim().toLowerCase(), name };
}

/**
 * Google: the issuer is shared by every Google account, and anyone can make a
 * consumer Google account on a work address. Only a Workspace account carries
 * `hd`, so it must be there and be the email's domain.
 */
export function googleHostedDomainOk(provider: string, c: Claims, email: string): boolean {
  if (provider !== 'google') return true;
  return typeof c.hd === 'string' && c.hd.toLowerCase() === emailDomain(email);
}

/** Values that say multi-factor on their own (RFC 8176 `mfa`, Entra's multipleauthn, the REFEDS MFA profile, phishing-resistant). */
const MFA_ON_ITS_OWN = new Set(['mfa', 'multipleauthn', 'multifactor', 'multi-factor', 'mobiletwofactorcontract', 'phishing-resistant', 'phr', 'phrh']);
/** RFC 8176 factors by kind: one of them alone is a single factor (an OTP, a key, a fingerprint). */
/** A Map, not an object: values come from the IdP, and "constructor" or "__proto__" must not read as a factor. */
const FACTOR_KIND = new Map<string, 'know' | 'have' | 'are'>(Object.entries({
  pwd: 'know', password: 'know', pin: 'know', kba: 'know',
  otp: 'have', hwk: 'have', swk: 'have', sms: 'have', tel: 'have', sc: 'have', pop: 'have', fido: 'have', smartcard: 'have',
  fpt: 'are', face: 'are', iris: 'are', retina: 'are', vbm: 'are', bio: 'are',
} as const));

/** The last segment of a URI-like value (".../profile/mfa" -> "mfa"), lower case; "no-mfa" stays "no-mfa". */
const lastSegment = (v: string): string => v.toLowerCase().split(/[/:#]/).filter(Boolean).pop() ?? '';

/**
 * Was this sign-in multi-factor, from `amr`-style values (OIDC `amr`, SAML
 * AuthnContextClassRef and Entra's authnmethodsreferences)? Yes when one
 * value says so on its own, or when the values hold factors of two different
 * kinds (`pwd` + `otp`). A lone `otp`, `hwk`, `swk` or `fido` is one factor
 * and is NOT MFA (security review 2026-12-17: it let a single-factor sign-in
 * skip Cue's code under "trust the provider's MFA").
 */
export function valuesSayMfa(values: string[]): boolean {
  const segs = values.map(lastSegment);
  if (segs.some((s) => MFA_ON_ITS_OWN.has(s))) return true;
  return new Set(segs.map((s) => FACTOR_KIND.get(s)).filter(Boolean)).size >= 2;
}

/**
 * Did the provider do MFA for this sign-in? `amr` by the rule above, or an
 * `acr` naming MFA on its own (Okta's and Entra's MFA contexts, the
 * phishing-resistant profile). Google Workspace sends neither, so a Google
 * connection never counts as MFA here.
 */
export function idpDidMfa(c: Claims): boolean {
  const amr = Array.isArray(c.amr) ? c.amr.filter((x): x is string => typeof x === 'string') : [];
  if (valuesSayMfa(amr)) return true;
  if (typeof c.acr !== 'string') return false;
  // Okta's "urn:okta:loa:2fa:any" is MFA; "...:2fa:any:ifpossible" only maybe, so it does not count.
  const parts = c.acr.toLowerCase().split(/[/:#]/).filter(Boolean);
  if (parts.includes('ifpossible')) return false;
  return parts.includes('2fa') || valuesSayMfa([c.acr]);
}

// ---- Which account --------------------------------------------------------

export type AccountDecision =
  | { action: 'signin' }
  | { action: 'link'; dropPassword: boolean }
  | { action: 'create' }
  | { action: 'refuse'; status: 403; message: string };

/**
 * Which account an SSO sign-in lands in. An identity already linked signs in
 * to its account. Otherwise the email's domain must be verified by THIS
 * workspace (its provider then speaks for that domain); without that nothing
 * is linked or made, so an outside provider cannot take over an account by
 * claiming its address. A matching account gets the identity; if it never
 * verified its address its password goes (pre-account takeover). Guests never.
 */
export function ssoAccountDecision(o: { byIdentity: { provider: string } | null; byEmail: { provider: string; emailVerified: boolean } | null; domainVerifiedHere: boolean }): AccountDecision {
  const guest = { action: 'refuse', status: 403, message: 'This address cannot be used to sign in.' } as const;
  if (o.byIdentity) return o.byIdentity.provider === 'guest' ? guest : { action: 'signin' };
  if (!o.domainVerifiedHere) return { action: 'refuse', status: 403, message: 'Your workspace has not verified this email domain for single sign-on. Ask its owner.' };
  if (!o.byEmail) return { action: 'create' };
  if (o.byEmail.provider === 'guest') return guest;
  return { action: 'link', dropPassword: !o.byEmail.emailVerified };
}

// ---- Require SSO ----------------------------------------------------------

export type NonSsoMethod = 'password' | 'email-link' | 'google' | 'github';

/**
 * May this account sign in without SSO? Yes unless its address is on a
 * domain that requires SSO. The owner of the workspace that requires it keeps
 * password and email-link sign-in (break-glass, so a broken provider never
 * locks the team out), still behind their two-step code.
 */
export function nonSsoAllowed(o: { required: { ownerId: string } | null; userId: string; method: NonSsoMethod }): { ok: true; breakGlass: boolean } | { ok: false } {
  if (!o.required) return { ok: true, breakGlass: false };
  if (o.required.ownerId === o.userId && (o.method === 'password' || o.method === 'email-link')) return { ok: true, breakGlass: true };
  return { ok: false };
}

export const SSO_REQUIRED_MESSAGE = 'Your organization requires single sign-on. Use "Sign in with SSO".';

/** PKCE S256 challenge of a verifier (RFC 7636). */
export const pkceChallenge = (verifier: string): string => crypto.createHash('sha256').update(verifier).digest('base64url');
