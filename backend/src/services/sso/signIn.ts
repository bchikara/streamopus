import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import { SsoAttempt, SsoConnection, SsoDomain, SsoIdentity, type ISsoAttempt, type ISsoConnection } from '../../models/Sso';
import { Workspace } from '../../models/Workspace';
import User, { type IUser } from '../../models/User';
import { open, seal } from '../../utils/secretBox';
import { logger } from '../../utils/logger';
import { safeReturnPath } from '../../utils/returnPath';
import { emailDomain, googleHostedDomainOk, idpDidMfa, pkceChallenge } from '../../utils/ssoRules';
import { auditInWorkspace } from '../audit/auditLog';
import { finishSignIn, type GateResult } from '../twoStep/gate';
import { authorizeUrl, discover, exchangeCode, verifyIdToken } from './oidc';
import { IdpError } from './idpHttp';
import { ssoRedirectUri } from './admin';
import { accountForSso, joinJustInTime } from './accounts';
import { SsoError } from './errors';
import { SAML_STATE, beginSamlAttempt, samlResultOf } from './saml';
import { samlIssuerKey } from '../../utils/samlRules';
import { scimBlocksSignIn } from '../scim/deprovision';

export { SsoError };

/**
 * Signing in through a workspace's identity provider (adv-sso), OpenID
 * Connect authorization code flow with PKCE (S256), `state` and `nonce`:
 *
 * 1. POST /api/auth/sso/start {email}: the address's verified domain names
 *    the workspace; an SsoAttempt keeps sha256(state), the sealed nonce and
 *    verifier, and sha256 of a random cookie `cue_sso` (httpOnly, path
 *    /api/auth/sso, 10 min) that binds it to this browser (login CSRF).
 * 2. The provider sends the person to <FRONTEND_URL>/sso/callback, which
 *    posts {code, state}. The attempt is taken once (state AND cookie must
 *    match), the code exchanged with the verifier, the ID token verified
 *    (services/sso/oidc.ts), then the account found or made
 *    (services/sso/accounts.ts) and the sign-in finished through the same
 *    gate as every other (two-step, suspension, Recent sign-ins).
 */

const COOKIE = 'cue_sso';
const COOKIE_PATH = '/api/auth/sso';
const ATTEMPT_MS = 10 * 60_000;
const sha = (v: string): string => crypto.createHash('sha256').update(v).digest('hex');
const random = (n = 32): string => crypto.randomBytes(n).toString('base64url');
const cookieOpts = { httpOnly: true, secure: true, sameSite: 'lax' as const, path: COOKIE_PATH };

type ConnWithSecret = ISsoConnection & { clientSecret: string };

async function beginAttempt(res: Response, conn: ISsoConnection, a: { purpose: 'signin' | 'test'; userId?: string; redirect?: unknown; remember?: boolean; loginHint?: string }): Promise<string> {
  let d;
  try { d = await discover(conn.issuer); } catch (e) { throw new SsoError(502, e instanceof IdpError ? e.message : 'The identity provider could not be reached.', 'idp'); }
  const state = random(); const nonce = random(); const verifier = random(48); const bind = random();
  await SsoAttempt.create({
    stateHash: sha(state), bindHash: sha(bind), workspaceId: conn.workspaceId, purpose: a.purpose,
    nonceSealed: seal(nonce, 'platform-tokens'), verifierSealed: seal(verifier, 'platform-tokens'), redirectUri: ssoRedirectUri(),
    userId: a.userId ? new mongoose.Types.ObjectId(a.userId) : null, redirect: safeReturnPath(a.redirect) ?? null,
    remember: a.remember !== false, expiresAt: new Date(Date.now() + ATTEMPT_MS),
  });
  res.cookie(COOKIE, bind, { ...cookieOpts, maxAge: ATTEMPT_MS });
  return authorizeUrl(d, { clientId: conn.clientId ?? '', redirectUri: ssoRedirectUri(), state, nonce, challenge: pkceChallenge(verifier), loginHint: a.loginHint });
}

/** The workspace SSO for this address, or a plain refusal. */
export async function startSso(res: Response, body: { email?: unknown; redirect?: unknown; remember?: unknown }): Promise<string> {
  const domain = emailDomain(body.email);
  const row = domain ? await SsoDomain.findOne({ domain, verifiedAt: { $type: 'date' } }).select('workspaceId').lean<{ workspaceId: mongoose.Types.ObjectId }>() : null;
  const conn = row ? await SsoConnection.findOne({ workspaceId: row.workspaceId, enabled: true }) : null;
  if (!conn) throw new SsoError(404, 'Single sign-on is not set up for this address. Sign in another way.', 'no-sso');
  if (conn.protocol === 'saml') return beginSamlAttempt(res, conn, { purpose: 'signin', redirect: body.redirect, remember: body.remember !== false });
  return beginAttempt(res, conn, { purpose: 'signin', redirect: body.redirect, remember: body.remember !== false, loginHint: String(body.email) });
}

/** The owner's test sign-in (Settings > Single sign-on): proves the setup before it can be turned on. */
export async function startSsoTest(res: Response, workspaceId: mongoose.Types.ObjectId, userId: string): Promise<string> {
  const conn = await SsoConnection.findOne({ workspaceId });
  if (!conn) throw new SsoError(409, 'Set up the connection first.', 'no-connection');
  if (conn.protocol === 'saml') return beginSamlAttempt(res, conn, { purpose: 'test', userId, redirect: '/dashboard/settings?s=sso' });
  return beginAttempt(res, conn, { purpose: 'test', userId, redirect: '/dashboard/settings?s=sso' });
}

/** OIDC: the attempt by state AND cookie. SAML: by the ACS's one-time code AND cookie, only once the ACS verified it. */
async function takeAttempt(req: Request, res: Response, state: unknown, code: unknown): Promise<ISsoAttempt> {
  const bind: unknown = req.cookies?.[COOKIE];
  res.clearCookie(COOKIE, cookieOpts);
  const saml = state === SAML_STATE;
  const key = saml ? code : state;
  if (typeof key !== 'string' || !key || key.length > 2048 || typeof bind !== 'string' || !bind) throw new SsoError(400, 'This sign-in expired or was started in another browser. Start again.', 'state');
  const filter = saml ? { stateHash: sha(key), bindHash: sha(bind), protocol: 'saml', stage: 'verified' } : { stateHash: sha(key), bindHash: sha(bind), protocol: { $ne: 'saml' } };
  const a = await SsoAttempt.findOneAndDelete(filter).lean<ISsoAttempt>();
  if (!a || a.expiresAt.getTime() < Date.now()) throw new SsoError(400, 'This sign-in expired or was started in another browser. Start again.', 'state');
  return a;
}

/** `issuer`: the SsoIdentity issuer (OIDC issuer, or saml:<workspace>:<entity ID>). */
interface Verified { issuer: string; sub: string; email: string; name: string; mfa: boolean; conn: ConnWithSecret; attempt: ISsoAttempt }

async function verifiedSaml(attempt: ISsoAttempt): Promise<Verified> {
  const conn = await SsoConnection.findOne({ workspaceId: attempt.workspaceId }) as ConnWithSecret | null;
  if (!conn || conn.protocol !== 'saml' || !conn.saml || (attempt.purpose === 'signin' && !conn.enabled)) throw new SsoError(403, 'Single sign-on is turned off for this workspace.', 'sso-off');
  const r = samlResultOf(attempt);
  return { issuer: samlIssuerKey(String(conn.workspaceId), conn.saml.entityId), ...r, conn, attempt };
}

async function verifiedSignIn(req: Request, res: Response, code: unknown, state: unknown): Promise<Verified> {
  const attempt = await takeAttempt(req, res, state, code);
  if (attempt.protocol === 'saml') return verifiedSaml(attempt);
  if (typeof code !== 'string' || !code || code.length > 2048) throw new SsoError(400, 'The identity provider did not send a sign-in code. Start again.', 'code');
  const conn = await SsoConnection.findOne({ workspaceId: attempt.workspaceId }).select('+clientSecret') as ConnWithSecret | null;
  if (!conn || conn.protocol === 'saml' || !conn.clientId || (attempt.purpose === 'signin' && !conn.enabled)) throw new SsoError(403, 'Single sign-on is turned off for this workspace.', 'sso-off');
  try {
    const d = await discover(conn.issuer);
    const idToken = await exchangeCode(d, { clientId: conn.clientId, clientSecret: open(conn.clientSecret, 'platform-tokens'), code, redirectUri: attempt.redirectUri, verifier: open(String(attempt.verifierSealed), 'platform-tokens') });
    const v = await verifyIdToken(d, idToken, { issuer: conn.issuer, clientId: conn.clientId, nonce: open(String(attempt.nonceSealed), 'platform-tokens') });
    if (!v.ok) {
      logger.warn('SSO ID token refused', { workspaceId: String(conn.workspaceId), reason: v.reason });
      throw new SsoError(401, v.reason === 'email-unverified' || v.reason === 'email' ? 'Your identity provider did not send a verified email address.' : 'The sign-in from your identity provider could not be verified. Try again.', 'token');
    }
    if (!googleHostedDomainOk(conn.provider, v.claims, v.email)) throw new SsoError(403, 'Use your organization\'s Google Workspace account.', 'hosted-domain');
    return { issuer: conn.issuer, sub: v.sub, email: v.email, name: v.name, mfa: idpDidMfa(v.claims), conn, attempt };
  } catch (e) {
    if (e instanceof SsoError) throw e;
    if (e instanceof IdpError) throw new SsoError(502, e.message, 'idp');
    throw e;
  }
}

export type SsoFinish = { kind: 'test'; email: string } | { kind: 'gate'; gate: GateResult; user: IUser; redirect: string | null };

/** POST /api/auth/sso/callback {code, state}. */
export async function finishSso(req: Request, res: Response, body: { code?: unknown; state?: unknown }): Promise<SsoFinish> {
  const v = await verifiedSignIn(req, res, body.code, body.state);
  if (v.attempt.purpose === 'test') {
    if (!v.attempt.userId || String(req.user?.userId ?? '') !== String(v.attempt.userId)) throw new SsoError(403, 'Finish the test signed in as the person who started it.', 'test-user');
    await SsoConnection.updateOne({ _id: v.conn._id }, { $set: { testedAt: new Date(), testedBy: v.attempt.userId } });
    auditInWorkspace(String(v.attempt.userId), v.conn.workspaceId, 'sso.tested', { kind: 'sso', id: String(v.conn.workspaceId), name: 'Single sign-on' }, `Test sign-in worked for ${emailDomain(v.email) ?? 'an address'}`);
    return { kind: 'test', email: v.email };
  }
  const ws = await Workspace.findById(v.conn.workspaceId).lean<{ _id: mongoose.Types.ObjectId; ownerId: mongoose.Types.ObjectId; members: Array<{ userId: mongoose.Types.ObjectId; role: string }>; name: string }>();
  if (!ws) throw new SsoError(404, 'This workspace no longer exists.', 'no-workspace');
  const user = await accountForSso({ issuer: v.issuer, sub: v.sub, email: v.email, name: v.name, workspaceId: ws._id });
  if (user.suspension?.at) throw new SsoError(403, 'This account is suspended.', 'suspended');
  if (await scimBlocksSignIn(user)) throw new SsoError(403, 'Your organization turned off this account. Ask your workspace owner.', 'deactivated');
  await joinJustInTime(ws, user, v.conn.defaultRole);
  await SsoIdentity.updateOne({ issuer: v.issuer, sub: v.sub }, { $set: { lastAt: new Date() } });
  await User.updateOne({ _id: user._id }, { $set: { currentWorkspaceId: ws._id } });
  const gate = await finishSignIn(req, res, user, 'sso', { remember: v.attempt.remember, redirect: v.attempt.redirect, idpMfa: v.conn.mfaPolicy === 'trust-idp' && v.mfa });
  return { kind: 'gate', gate, user, redirect: v.attempt.redirect ?? null };
}

export const SSO_COOKIE_FOR_CHECKS = COOKIE;
