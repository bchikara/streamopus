import crypto from 'node:crypto';
import { Request, Response } from 'express';
import { OAuth2Client } from 'google-auth-library';
import axios from 'axios';
import User, { IUser } from '../models/User';
import { startSignIn } from '../services/signInSession';
import { findAccountByEmail } from '../services/accountLookup';
import { sendSignInMethodAddedEmail } from '../services/authEmails';
import { canonicalEmail, socialLinkDecision, stateMatches, type SocialProvider } from '../utils/authRules';
import { env } from '../config/env';
import { logger } from '../utils/logger';

interface GithubEmail {
  email: string;
  primary: boolean;
  verified: boolean;
}

interface SocialProfile { provider: SocialProvider; providerId: string; email: string; emailVerified: boolean; name?: string; picture?: string }

const googleClient = new OAuth2Client(env.GOOGLE_CLIENT_ID || undefined);
const GH_COOKIE = 'ghOauth';
const GH_COOKIE_PATH = '/api/oauth';
const GH_STATE_MS = 10 * 60 * 1000;

class OAuthRefusal extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

/**
 * Finds or makes the account for a Google/GitHub identity under the linking
 * rules in utils/authRules socialLinkDecision: the provider must have
 * verified the address; an unverified Cue account loses its password; a
 * verified one keeps it and is told by email. Guest identities never link.
 */
async function accountForSocial(p: SocialProfile): Promise<IUser> {
  const email = canonicalEmail(p.email);
  const existing = await findAccountByEmail(email, '+password');
  const decision = socialLinkDecision(
    existing ? { provider: existing.provider, emailVerified: existing.emailVerified, hasPassword: Boolean(existing.password) } : null,
    p.provider, p.emailVerified,
  );
  if (decision.action === 'refuse') throw new OAuthRefusal(decision.status, decision.message);
  if (decision.action === 'create' || !existing) {
    return User.create({
      name: p.name || (p.provider === 'google' ? 'Google User' : 'GitHub User'), email, picture: p.picture,
      provider: p.provider, providerId: p.providerId, emailVerified: true,
      onboarding: { startedAt: new Date() },
    });
  }
  if (decision.action === 'signin') return existing;
  if (decision.dropPassword) existing.password = undefined;
  existing.provider = p.provider;
  existing.providerId = p.providerId;
  existing.picture = existing.picture || p.picture;
  existing.emailVerified = true;
  // Any pending verification link is moot now; a stale one must not linger.
  existing.emailVerificationToken = undefined;
  existing.emailVerificationExpires = undefined;
  await existing.save();
  if (decision.notify) void sendSignInMethodAddedEmail(existing.email, existing.name, p.provider);
  return existing;
}

async function finishSocial(res: Response, p: SocialProfile, label: string): Promise<void> {
  const user = await accountForSocial(p);
  const accessToken = await startSignIn(res, user);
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
    res.status(error.status).json({ success: false, message: error.message });
    return;
  }
  logger.error(`${label} auth error`, error as Error);
  res.status(500).json({ success: false, message: `${label} sign-in failed. Try again.` });
}

export const googleAuth = async (req: Request, res: Response) => {
  try {
    const { credential } = req.body as { credential?: unknown };
    if (typeof credential !== 'string' || !credential) {
      return res.status(400).json({ success: false, message: 'Google credential is required' });
    }
    // Without our client id the token's audience would go unchecked, and a
    // token issued to any other Google app would sign in here.
    if (!env.GOOGLE_CLIENT_ID) {
      return res.status(503).json({ success: false, message: 'Google sign-in is not set up' });
    }
    const ticket = await googleClient.verifyIdToken({ idToken: credential, audience: env.GOOGLE_CLIENT_ID });
    const payload = ticket.getPayload();
    if (!payload?.email || !payload.sub) {
      return res.status(400).json({ success: false, message: 'Invalid Google token' });
    }
    await finishSocial(res, {
      provider: 'google', providerId: payload.sub, email: payload.email,
      emailVerified: payload.email_verified === true, name: payload.name, picture: payload.picture,
    }, 'Google');
  } catch (error: unknown) {
    oauthFailed(res, error, 'Google');
  }
};

const b64url = (buf: Buffer) => buf.toString('base64url');

/**
 * Starts GitHub sign-in: a random `state` (CSRF) and a PKCE verifier (S256)
 * kept in an HTTP-only cookie for 10 minutes; the URL carries the state and
 * the challenge. The callback page posts the code and state back to /github.
 */
export const getGithubAuthUrl = (_req: Request, res: Response) => {
  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) {
    return res.status(503).json({ success: false, message: 'GitHub sign-in is not set up' });
  }
  const state = b64url(crypto.randomBytes(24));
  const verifier = b64url(crypto.randomBytes(32));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  res.cookie(GH_COOKIE, `${state}.${verifier}`, { httpOnly: true, secure: true, sameSite: 'lax', maxAge: GH_STATE_MS, path: GH_COOKIE_PATH });
  const params = new URLSearchParams({ client_id: env.GITHUB_CLIENT_ID, scope: 'read:user user:email', state, code_challenge: challenge, code_challenge_method: 'S256' });
  res.status(200).json({ success: true, data: { url: `https://github.com/login/oauth/authorize?${params.toString()}` } });
};

async function githubProfile(code: string, verifier: string): Promise<SocialProfile> {
  const tokenResponse = await axios.post(
    'https://github.com/login/oauth/access_token',
    { client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, code, code_verifier: verifier },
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
    res.clearCookie(GH_COOKIE, { httpOnly: true, secure: true, sameSite: 'lax', path: GH_COOKIE_PATH });
    if (typeof code !== 'string' || !code) {
      return res.status(400).json({ success: false, message: 'GitHub authorization code is required' });
    }
    if (kept.length !== 2 || !stateMatches(state, kept[0])) {
      return res.status(400).json({ success: false, code: 'state', message: 'This GitHub sign-in expired or was started elsewhere. Start again.' });
    }
    await finishSocial(res, await githubProfile(code, kept[1]), 'GitHub');
  } catch (error: unknown) {
    oauthFailed(res, error, 'GitHub');
  }
};
