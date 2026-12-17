import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import { SAML, ValidateInResponseTo, type CacheProvider, type Profile } from '@node-saml/node-saml';
import { env } from '../../config/env';
import { SAML_ATTEMPT_MS, SAML_CLOCK_SKEW_MS, SAML_HANDOFF_MS, SAML_MAX_ASSERTION_AGE_MS, SAML_MAX_RESPONSE_BYTES } from '../../config/ssoLimits';
import { SsoAttempt, SsoConnection, type ISsoAttempt, type ISsoConnection } from '../../models/Sso';
import { logger } from '../../utils/logger';
import { safeReturnPath } from '../../utils/returnPath';
import { confirmationRefusal, responseRefusal, samlPerson } from '../../utils/samlRules';
import { open, seal } from '../../utils/secretBox';
import { requestCache, startCache } from './samlCache';
import { SsoError } from './errors';

/**
 * SAML 2.0 sign-in, SP-initiated, HTTP-Redirect AuthnRequest and HTTP-POST
 * response (adv-sso). @node-saml/node-saml (MIT, pinned 5.2.0) verifies the
 * XML signature (on the Response and/or the Assertion, against the
 * connection's certificates only, never a key in the message), the
 * Assertion's Issuer, audience, NotBefore/NotOnOrAfter with 60 s skew, the
 * assertion's age, InResponseTo against our one request, and refuses a
 * replayed assertion ID (Redis, samlCache.ts). utils/samlRules.ts adds the
 * structure checks before it (signature wrapping, encrypted or extra
 * assertions, SHA-1/HMAC, DOCTYPE, Destination) and Recipient/InResponseTo
 * on the verified assertion after it.
 *
 * Flow: start (POST /api/auth/sso/start, or the owner's test) keeps an
 * SsoAttempt {requestId, stage sent} bound to this browser by the `cue_sso`
 * cookie (SameSite=None here: the IdP posts the response from its own site;
 * the cookie is only a random binding, never a sign-in) -> the IdP posts to
 * the ACS, which claims the attempt by that cookie once, verifies, seals the
 * person on the attempt and sends the browser to the app's /sso/callback
 * with a one-time code -> the callback posts {code, state: 'saml'} like OIDC
 * (services/sso/signIn.ts), which takes the attempt by code AND cookie and
 * finishes through the same account, JIT, Require SSO and two-step rules.
 */

const COOKIE = 'cue_sso';
const COOKIE_PATH = '/api/auth/sso';
const sha = (v: string): string => crypto.createHash('sha256').update(v).digest('hex');
const random = (n = 32): string => crypto.randomBytes(n).toString('base64url');
const samlCookie = { httpOnly: true, secure: true, sameSite: 'none' as const, path: COOKIE_PATH };

export const SAML_STATE = 'saml';

const apiBase = (): string => env.PUBLIC_API_URL || 'https://localhost:8000';
const frontBase = (): string => env.FRONTEND_URL.split(',')[0].trim().replace(/\/+$/, '');

/** SAML needs the API's own public address (the ACS the IdP posts to); production must set PUBLIC_API_URL. */
export const samlAvailable = (): boolean => Boolean(env.PUBLIC_API_URL) || env.NODE_ENV !== 'production';

/** What the owner copies into the IdP: entity ID (= the metadata address), ACS, metadata. */
export function samlSpUrls(workspaceId: string): { entityId: string; acsUrl: string; metadataUrl: string } {
  const root = `${apiBase()}/api/auth/sso/saml/${workspaceId}`;
  return { entityId: `${root}/metadata`, acsUrl: `${root}/acs`, metadataUrl: `${root}/metadata` };
}

type SamlConn = ISsoConnection & { saml: NonNullable<ISsoConnection['saml']> };
const isSaml = (c: ISsoConnection | null): c is SamlConn => Boolean(c && c.protocol === 'saml' && c.saml && c.saml.certs.length);

function samlFor(conn: SamlConn, cache: CacheProvider, requestId?: string): SAML {
  const sp = samlSpUrls(String(conn.workspaceId));
  return new SAML({
    issuer: sp.entityId, callbackUrl: sp.acsUrl, audience: sp.entityId, entryPoint: conn.saml.ssoUrl,
    idpCert: conn.saml.certs, idpIssuer: conn.saml.entityId,
    wantAssertionsSigned: false, wantAuthnResponseSigned: false,
    acceptedClockSkewMs: SAML_CLOCK_SKEW_MS, maxAssertionAgeMs: SAML_MAX_ASSERTION_AGE_MS,
    validateInResponseTo: ValidateInResponseTo.always, requestIdExpirationPeriodMs: SAML_ATTEMPT_MS,
    rejectReplayedAssertions: true, cacheProvider: cache,
    identifierFormat: null, disableRequestedAuthnContext: true,
    ...(requestId ? { generateUniqueId: () => requestId } : {}),
  });
}

/** The SP metadata the IdP can import (no signing or encryption keys: Cue does not sign requests or take encrypted assertions). */
export async function spMetadata(workspaceId: string): Promise<string | null> {
  if (!mongoose.Types.ObjectId.isValid(workspaceId)) return null;
  const conn = await SsoConnection.findOne({ workspaceId, protocol: 'saml' });
  if (!isSaml(conn)) return null;
  return samlFor(conn, startCache).generateServiceProviderMetadata(null, null);
}

export interface SamlStart { purpose: 'signin' | 'test'; userId?: string; redirect?: unknown; remember?: boolean }

/** Starts a SAML sign-in: the attempt, the binding cookie, and the IdP address with the AuthnRequest. */
export async function beginSamlAttempt(res: Response, conn: ISsoConnection, a: SamlStart): Promise<string> {
  if (!isSaml(conn) || !samlAvailable()) throw new SsoError(409, 'The SAML connection is not complete.', 'no-connection');
  const requestId = `_${crypto.randomBytes(20).toString('hex')}`;
  const url = await samlFor(conn, startCache, requestId).getAuthorizeUrlAsync('', {});
  const bind = random();
  await SsoAttempt.create({
    stateHash: sha(random()), bindHash: sha(bind), workspaceId: conn.workspaceId, purpose: a.purpose, protocol: 'saml',
    requestId, stage: 'sent', redirectUri: samlSpUrls(String(conn.workspaceId)).acsUrl,
    userId: a.userId ? new mongoose.Types.ObjectId(a.userId) : null, redirect: safeReturnPath(a.redirect) ?? null,
    remember: a.remember !== false, expiresAt: new Date(Date.now() + SAML_ATTEMPT_MS),
  });
  res.cookie(COOKIE, bind, { ...samlCookie, maxAge: SAML_ATTEMPT_MS });
  return url;
}

const refuse = (reason: string): never => { throw new SsoError(401, 'The sign-in from your identity provider could not be verified. Try again.', `saml-${reason}`); };

/**
 * The posted response as base64 and as XML. Only ASCII line breaks, tabs and
 * spaces are stripped (JavaScript's \s also takes Unicode spaces, which Node's
 * base64 decoder reads as data: U+202F as "/"), anything else is refused, and
 * the library is given this same cleaned text, so the structure check and the
 * signature check read one document (security review 2026-12-17).
 */
function decodeResponse(raw: unknown): { b64: string; xml: string } {
  if (typeof raw !== 'string' || !raw || raw.length > SAML_MAX_RESPONSE_BYTES) return refuse('size');
  const b64 = raw.replace(/[ \t\r\n]+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return refuse('encoding');
  return { b64, xml: Buffer.from(b64, 'base64').toString('utf8') };
}

/** Claims the browser's waiting attempt for this workspace, once. */
async function claimAttempt(req: Request, workspaceId: string): Promise<ISsoAttempt> {
  const bind: unknown = req.cookies?.[COOKIE];
  if (typeof bind !== 'string' || !bind || !mongoose.Types.ObjectId.isValid(workspaceId)) throw new SsoError(400, 'This sign-in expired or was started in another browser. Start again.', 'state');
  const a = await SsoAttempt.findOneAndUpdate(
    { bindHash: sha(bind), workspaceId, protocol: 'saml', stage: 'sent', expiresAt: { $gt: new Date() } },
    { $set: { stage: 'acs' } }, { new: true },
  ).lean<ISsoAttempt>();
  if (!a || !a.requestId) throw new SsoError(400, 'This sign-in expired or was started in another browser. Start again.', 'state');
  return a;
}

async function verifyResponse(conn: SamlConn, a: ISsoAttempt, raw: unknown): Promise<{ sub: string; email: string; name: string; mfa: boolean }> {
  const requestId = String(a.requestId);
  const acs = samlSpUrls(String(conn.workspaceId)).acsUrl;
  const { b64, xml } = decodeResponse(raw);
  const shape = responseRefusal(xml, acs);
  if (!shape.ok) return refuse(shape.reason);
  let profile: Profile | null;
  try {
    ({ profile } = await samlFor(conn, requestCache(requestId)).validatePostResponseAsync({ SAMLResponse: b64 }));
  } catch (e) {
    const msg = (e as Error).message ?? '';
    // The library's words only up to the first quote or colon: they can carry issuer or audience values from the message.
    logger.warn('SAML response refused', { workspaceId: String(conn.workspaceId), reason: msg.split(/[:"]/)[0].slice(0, 80) });
    return refuse(/already been received/.test(msg) ? 'replay' : /audience/i.test(msg) ? 'audience' : /expired|NotBefore|NotOnOrAfter|too old/i.test(msg) ? 'time' : 'signature');
  }
  const assertionXml = profile?.getAssertionXml?.() ?? '';
  if (!profile || !assertionXml || profile.issuer !== conn.saml.entityId) return refuse('issuer');
  const conf = confirmationRefusal(assertionXml, acs, requestId);
  if (!conf.ok) return refuse(conf.reason);
  const person = samlPerson(profile as Record<string, unknown>, assertionXml);
  if (!person.ok) throw new SsoError(401, 'Your identity provider did not send an email address.', 'token');
  return person;
}

/**
 * POST /api/auth/sso/saml/:workspaceId/acs. Always answers with a redirect
 * to the app: a one-time code on success, an error code otherwise (the
 * attempt is gone either way).
 */
export async function consumeAcs(req: Request, res: Response, workspaceId: string): Promise<string> {
  let attempt: ISsoAttempt | null = null;
  try {
    attempt = await claimAttempt(req, workspaceId);
    const conn = await SsoConnection.findOne({ workspaceId: attempt.workspaceId });
    if (!isSaml(conn) || (attempt.purpose === 'signin' && !conn.enabled)) throw new SsoError(403, 'Single sign-on is turned off for this workspace.', 'sso-off');
    const person = await verifyResponse(conn, attempt, (req.body as { SAMLResponse?: unknown } | undefined)?.SAMLResponse);
    const code = random();
    const r = await SsoAttempt.updateOne({ _id: attempt._id, stage: 'acs' }, {
      $set: { stage: 'verified', stateHash: sha(code), resultSealed: seal(JSON.stringify(person), 'platform-tokens'), expiresAt: new Date(Date.now() + SAML_HANDOFF_MS) },
    });
    if (!r.modifiedCount) throw new SsoError(400, 'This sign-in was already used. Start again.', 'state');
    return `${frontBase()}/sso/callback?code=${encodeURIComponent(code)}&state=${SAML_STATE}`;
  } catch (e) {
    if (attempt) await SsoAttempt.deleteOne({ _id: attempt._id });
    res.clearCookie(COOKIE, samlCookie);
    const code = e instanceof SsoError ? e.code : 'saml-error';
    if (!(e instanceof SsoError)) logger.error('SAML ACS failed', e as Error);
    return `${frontBase()}/sso/callback?error=${encodeURIComponent(code)}`;
  }
}

export interface SamlResult { sub: string; email: string; name: string; mfa: boolean }

/** The verified person the ACS sealed on the attempt (signIn.ts takes the attempt by code and cookie first). */
export function samlResultOf(a: ISsoAttempt): SamlResult {
  if (a.protocol !== 'saml' || a.stage !== 'verified' || !a.resultSealed) throw new SsoError(400, 'This sign-in expired or was started in another browser. Start again.', 'state');
  const v = JSON.parse(open(a.resultSealed, 'platform-tokens')) as SamlResult;
  return { sub: String(v.sub), email: String(v.email), name: String(v.name ?? ''), mfa: v.mfa === true };
}

export const SAML_COOKIE = { name: COOKIE, options: samlCookie };
