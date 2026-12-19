import crypto from 'node:crypto';
import { Request, Response } from 'express';
import { OAuth2Client, type TokenPayload } from 'google-auth-library';
import axios from 'axios';
import User, { IUser } from '../models/User';
import { DEACTIVATED_ANSWER, finishSignIn, SSO_REQUIRED_ANSWER, TWO_STEP_ANSWER } from '../services/twoStep/gate';
import { findAccountByEmail } from '../services/accountLookup';
import { addIdentity, findAccountByIdentity, migrateIdentities } from '../services/linkedIdentities';
import { sendSignInMethodAddedEmail } from '../services/authEmails';
import { canonicalEmail, stateMatches, type SocialProvider } from '../utils/authRules';
import { googleTokenVerdict, socialDecision } from '../utils/identityRules';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { track } from '../services/analytics/track';
import { attributeSignup, signupVia } from '../services/growth/attribution';
import { comingSoon } from '../utils/comingSoon';
import { SUSPENDED_SIGNIN } from '../utils/trustRules';
import { trialEndFrom } from '../utils/billing/entitlement';

interface GithubEmail {
  email: string;
  primary: boolean;
  verified: boolean;
}

interface SocialProfile { provider: SocialProvider; providerId: string; email: string; emailVerified: boolean; name?: string; picture?: string }

const googleClient = new OAuth2Client(env.GOOGLE_CLIENT_ID || undefined);
const OAUTH_COOKIE_PATH = '/api/oauth';
const GH_COOKIE = 'ghOauth';
const GH_STATE_MS = 10 * 60 * 1000;
const GOOGLE_NONCE_COOKIE = 'gNonce';
const GOOGLE_NONCE_MS = 30 * 60 * 1000;
const G_COOKIE = 'gOauth';
const G_STATE_MS = 10 * 60 * 1000;
const cookieOptions = { httpOnly: true, secure: true, sameSite: 'lax' as const, path: OAUTH_COOKIE_PATH };

const githubConfigured = () => Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET);
/** Our own "Continue with Google" button (code flow) needs the client secret; One Tap needs only the id. */
const googleCodeConfigured = () => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
/** Google sends the person back here (register it as an authorised redirect URI of the web client). */
const googleCallbackUrl = () => `${env.FRONTEND_URL}/oauth/google/callback`;
/** GitHub sends the person back here (register it as the OAuth app's callback URL). */
const githubCallbackUrl = () => `${env.FRONTEND_URL}/oauth/github/callback`;

class OAuthRefusal extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) { super(message); }
}

/** Accounts made by this request (the sign-up is credited to a referral and counted once, in finishSocial). */
const madeNow = new WeakSet<IUser>();

/** A new account for a Google/GitHub identity: verified (the provider vouched), first-run questions on. */
async function createSocialAccount(p: SocialProfile, email: string): Promise<IUser> {
  const user = await User.create({
    name: p.name || (p.provider === 'google' ? 'Google User' : 'GitHub User'), email, picture: p.picture,
    provider: p.provider, emailVerified: true, trialEndsAt: trialEndFrom(new Date()),
    identities: [{ provider: p.provider, providerId: p.providerId, email, linkedAt: new Date() }],
    onboarding: { startedAt: new Date() },
  });
  madeNow.add(user);
  return user;
}

/**
 * Finds or makes the account for a Google/GitHub identity
 * (utils/identityRules socialDecision): an identity on an account's list signs
 * in to it; otherwise the provider must have verified the address, and an
 * account with that address gets the identity added to its list (an
 * unverified one loses its password, a verified one is told by email).
 */
async function accountForSocial(p: SocialProfile): Promise<IUser> {
  const email = p.email ? canonicalEmail(p.email) : '';
  const byIdentity = await findAccountByIdentity(p.provider, p.providerId);
  const byEmail = byIdentity || !email ? null : await findAccountByEmail(email, '+password');
  const decision = socialDecision({
    provider: p.provider, providerEmailVerified: p.emailVerified && Boolean(email), byIdentity,
    byEmail: byEmail ? { provider: byEmail.provider, emailVerified: byEmail.emailVerified, hasPassword: Boolean(byEmail.password) } : null,
  });
  if (decision.action === 'refuse') throw new OAuthRefusal(decision.status, decision.message);
  if (decision.action === 'signin' && byIdentity) {
    await migrateIdentities(byIdentity);
    return byIdentity;
  }
  if (decision.action === 'create' || !byEmail) return createSocialAccount(p, email);
  if (decision.action === 'link' && decision.dropPassword) byEmail.password = undefined;
  byEmail.picture = byEmail.picture || p.picture;
  byEmail.emailVerified = true;
  // Any pending verification link is moot now; a stale one must not linger.
  byEmail.emailVerificationToken = undefined;
  byEmail.emailVerificationExpires = undefined;
  await byEmail.save();
  await addIdentity(byEmail, { provider: p.provider, providerId: p.providerId, email, linkedAt: new Date() });
  if (decision.action === 'link' && decision.notify) {
    void sendSignInMethodAddedEmail(byEmail.email, byEmail.name, p.provider, Boolean(byEmail.password));
  }
  return byEmail;
}

async function finishSocial(req: Request, res: Response, p: SocialProfile, label: string): Promise<void> {
  const user = await accountForSocial(p);
  if (user.suspension?.at) { res.status(403).json({ success: false, code: 'suspended', message: SUSPENDED_SIGNIN }); return; }
  if (madeNow.has(user)) {
    const how = signupVia(await attributeSignup(req, res, user), (req.body as { from?: unknown } | undefined)?.from);
    track(user._id, 'signed_up', { method: p.provider, via: how });
  }
  // Google/GitHub ran their own sign-in: a code is asked only with "Always ask" or a workspace rule (utils/twoStepRules.ts).
  const gate = await finishSignIn(req, res, user, p.provider);
  if (gate.kind === 'two-step') { res.status(200).json(TWO_STEP_ANSWER); return; }
  if (gate.kind === 'sso-required') { res.status(403).json(SSO_REQUIRED_ANSWER); return; }
  if (gate.kind === 'deactivated') { res.status(403).json(DEACTIVATED_ANSWER); return; }
  const accessToken = gate.accessToken;
  res.status(200).json({
    success: true, message: `${label} authentication successful!`,
    data: {
      accessToken,
      user: {
        id: user._id, name: user.name, email: user.email, picture: user.picture,
        emailVerified: user.emailVerified, provider: user.provider,
        useCase: user.useCase, teamSize: user.teamSize,
      },
    },
  });
}

function oauthFailed(res: Response, error: unknown, label: string): void {
  if (error instanceof OAuthRefusal) {
    res.status(error.status).json({ success: false, message: error.message, ...(error.code ? { code: error.code } : {}) });
    return;
  }
  logger.error(`${label} auth error`, error as Error);
  res.status(500).json({ success: false, message: `${label} sign-in failed. Try again.` });
}

const b64url = (buf: Buffer) => buf.toString('base64url');

/** Which sign-in buttons to show; a provider without its keys is simply not offered. */
export const oauthProviders = (_req: Request, res: Response) => {
  res.status(200).json({ success: true, data: { google: Boolean(env.GOOGLE_CLIENT_ID), googleCode: googleCodeConfigured(), github: githubConfigured() } });
};

/**
 * A fresh nonce for Google Identity Services: kept in an HTTP-only cookie for
 * 30 minutes and handed to the page, which passes it to google.accounts.id.initialize.
 * The ID token must carry it back (googleAuth).
 */
export const googleNonce = (_req: Request, res: Response) => {
  if (!env.GOOGLE_CLIENT_ID) return res.status(503).json({ success: false, message: comingSoon('Google sign-in') });
  const nonce = b64url(crypto.randomBytes(24));
  res.cookie(GOOGLE_NONCE_COOKIE, nonce, { ...cookieOptions, maxAge: GOOGLE_NONCE_MS });
  res.status(200).json({ success: true, data: { nonce } });
};

/**
 * The one check every Google sign-in passes (the button Google draws, One Tap and our own button's code flow):
 * the ID token's signature and audience (our client id: a token issued to any other Google app is refused),
 * then its nonce against the one this browser was given, and the g_csrf_token double submit when sent.
 */
async function verifiedGoogleIdToken(idToken: string, keptNonce: unknown, csrf?: { body: unknown; cookie: unknown }): Promise<SocialProfile> {
  let payload: TokenPayload | undefined;
  try {
    payload = (await googleClient.verifyIdToken({ idToken, audience: env.GOOGLE_CLIENT_ID })).getPayload();
  } catch {
    throw new OAuthRefusal(400, 'Invalid Google token', 'token');
  }
  if (!payload?.sub) throw new OAuthRefusal(400, 'Invalid Google token', 'token');
  const verdict = googleTokenVerdict({ tokenNonce: payload.nonce, keptNonce, bodyCsrf: csrf?.body, cookieCsrf: csrf?.cookie });
  if (!verdict.ok) throw new OAuthRefusal(400, verdict.message, verdict.reason);
  return {
    provider: 'google', providerId: payload.sub, email: payload.email ?? '',
    emailVerified: payload.email_verified === true, name: payload.name, picture: payload.picture,
  };
}

export const googleAuth = async (req: Request, res: Response) => {
  // One nonce per attempt: the page asks for a new one before trying again.
  res.clearCookie(GOOGLE_NONCE_COOKIE, cookieOptions);
  try {
    const { credential } = req.body as { credential?: unknown };
    if (typeof credential !== 'string' || !credential) {
      return res.status(400).json({ success: false, message: 'Google credential is required' });
    }
    // Without our client id the token's audience would go unchecked, and a
    // token issued to any other Google app would sign in here.
    if (!env.GOOGLE_CLIENT_ID) {
      return res.status(503).json({ success: false, message: comingSoon('Google sign-in') });
    }
    const body = req.body as { g_csrf_token?: unknown };
    const profile = await verifiedGoogleIdToken(credential, req.cookies?.[GOOGLE_NONCE_COOKIE], { body: body.g_csrf_token, cookie: req.cookies?.g_csrf_token });
    await finishSocial(req, res, profile, 'Google');
  } catch (error: unknown) {
    oauthFailed(res, error, 'Google');
  }
};

/**
 * Starts Google sign-in from our own button (OpenID Connect code flow, as GitHub's below): a random `state`
 * (CSRF), a `nonce` the ID token must carry, and a PKCE verifier (S256), kept in an HTTP-only cookie for
 * 10 minutes. Google returns to <FRONTEND_URL>/oauth/google/callback, which posts the code and state to /google/code.
 */
export const getGoogleAuthUrl = (_req: Request, res: Response) => {
  if (!googleCodeConfigured()) return res.status(503).json({ success: false, message: comingSoon('Google sign-in') });
  const state = b64url(crypto.randomBytes(24));
  const nonce = b64url(crypto.randomBytes(24));
  const verifier = b64url(crypto.randomBytes(32));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  res.cookie(G_COOKIE, `${state}.${nonce}.${verifier}`, { ...cookieOptions, maxAge: G_STATE_MS });
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID, redirect_uri: googleCallbackUrl(), response_type: 'code', scope: 'openid email profile',
    state, nonce, code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account',
  });
  res.status(200).json({ success: true, data: { url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}` } });
};

/** Trades the code for Google's ID token (the PKCE verifier proves this browser started it). */
async function googleIdTokenFor(code: string, verifier: string): Promise<string> {
  const form = new URLSearchParams({
    code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: googleCallbackUrl(),
    grant_type: 'authorization_code', code_verifier: verifier,
  });
  const r = await axios.post('https://oauth2.googleapis.com/token', form.toString(), {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, timeout: 10_000, validateStatus: () => true,
  });
  const idToken: unknown = r.data?.id_token;
  if (r.status !== 200 || typeof idToken !== 'string' || !idToken) throw new OAuthRefusal(400, 'Google did not accept the sign-in. Try again.', 'exchange');
  return idToken;
}

export const googleCodeAuth = async (req: Request, res: Response) => {
  try {
    const { code, state } = req.body as { code?: unknown; state?: unknown };
    const kept = typeof req.cookies?.[G_COOKIE] === 'string' ? String(req.cookies[G_COOKIE]).split('.') : [];
    res.clearCookie(G_COOKIE, cookieOptions);
    if (!googleCodeConfigured()) return res.status(503).json({ success: false, message: comingSoon('Google sign-in') });
    if (typeof code !== 'string' || !code) return res.status(400).json({ success: false, message: 'Google authorization code is required' });
    if (kept.length !== 3 || !stateMatches(state, kept[0])) {
      return res.status(400).json({ success: false, code: 'state', message: 'This Google sign-in expired or was started elsewhere. Start again.' });
    }
    const profile = await verifiedGoogleIdToken(await googleIdTokenFor(code, kept[2]), kept[1]);
    await finishSocial(req, res, profile, 'Google');
  } catch (error: unknown) {
    oauthFailed(res, error, 'Google');
  }
};

/**
 * Starts GitHub sign-in: a random `state` (CSRF) and a PKCE verifier (S256)
 * kept in an HTTP-only cookie for 10 minutes; the URL carries the state and
 * the challenge. GitHub returns to <FRONTEND_URL>/oauth/github/callback, which
 * posts the code and state back to /github.
 */
export const getGithubAuthUrl = (_req: Request, res: Response) => {
  if (!githubConfigured()) {
    return res.status(503).json({ success: false, message: comingSoon('GitHub sign-in') });
  }
  const state = b64url(crypto.randomBytes(24));
  const verifier = b64url(crypto.randomBytes(32));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  res.cookie(GH_COOKIE, `${state}.${verifier}`, { ...cookieOptions, maxAge: GH_STATE_MS });
  const params = new URLSearchParams({
    client_id: env.GITHUB_CLIENT_ID, redirect_uri: githubCallbackUrl(), scope: 'read:user user:email',
    state, code_challenge: challenge, code_challenge_method: 'S256', allow_signup: 'true',
  });
  res.status(200).json({ success: true, data: { url: `https://github.com/login/oauth/authorize?${params.toString()}` } });
};

async function githubProfile(code: string, verifier: string): Promise<SocialProfile> {
  const tokenResponse = await axios.post(
    'https://github.com/login/oauth/access_token',
    { client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, code, code_verifier: verifier, redirect_uri: githubCallbackUrl() },
    { headers: { Accept: 'application/json' }, timeout: 10_000 },
  );
  const ghToken: unknown = tokenResponse.data?.access_token;
  if (typeof ghToken !== 'string' || !ghToken) throw new OAuthRefusal(400, 'GitHub did not accept the sign-in. Try again.');
  const headers = { Authorization: `Bearer ${ghToken}` };
  const [userResponse, emailResponse] = await Promise.all([
    axios.get('https://api.github.com/user', { headers, timeout: 10_000 }),
    axios.get('https://api.github.com/user/emails', { headers, timeout: 10_000 }),
  ]);
  const emails = Array.isArray(emailResponse.data) ? (emailResponse.data as GithubEmail[]) : [];
  const primary = emails.find((e) => e.primary && e.verified) ?? emails.find((e) => e.verified);
  const { id, name, avatar_url: avatar } = userResponse.data as { id: number; name?: string; avatar_url?: string };
  return { provider: 'github', providerId: String(id), email: primary?.email ?? '', emailVerified: Boolean(primary), name, picture: avatar };
}

export const githubAuth = async (req: Request, res: Response) => {
  try {
    const { code, state } = req.body as { code?: unknown; state?: unknown };
    const kept = typeof req.cookies?.[GH_COOKIE] === 'string' ? String(req.cookies[GH_COOKIE]).split('.') : [];
    res.clearCookie(GH_COOKIE, cookieOptions);
    if (!githubConfigured()) {
      return res.status(503).json({ success: false, message: comingSoon('GitHub sign-in') });
    }
    if (typeof code !== 'string' || !code) {
      return res.status(400).json({ success: false, message: 'GitHub authorization code is required' });
    }
    if (kept.length !== 2 || !stateMatches(state, kept[0])) {
      return res.status(400).json({ success: false, code: 'state', message: 'This GitHub sign-in expired or was started elsewhere. Start again.' });
    }
    await finishSocial(req, res, await githubProfile(code, kept[1]), 'GitHub');
  } catch (error: unknown) {
    oauthFailed(res, error, 'GitHub');
  }
};
