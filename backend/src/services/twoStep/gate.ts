import type { Request, Response } from 'express';
import { checkNonSsoSignIn } from '../sso/policy';
import { scimBlocksSignIn } from '../scim/deprovision';
import { SSO_REQUIRED_MESSAGE } from '../../utils/ssoRules';
import User, { type IUser } from '../../models/User';
import { TrustedDevice, TwoStepChallenge, type ITwoStepChallenge } from '../../models/TwoFactor';
import { deviceLabel } from '../../utils/deviceLabel';
import { safeReturnPath } from '../../utils/returnPath';
import { SUSPENDED_SIGNIN } from '../../utils/trustRules';
import { CHALLENGE_MAX_ATTEMPTS, CHALLENGE_MS, TRUST_MS, TWO_STEP_MESSAGES, challengeNeeded, type SignInMethod } from '../../utils/twoStepRules';
import { startSignInFamily } from '../signInSession';
import { CHALLENGE_COOKIE, TRUST_COOKIE, clearChallengeCookie, newToken, readCookie, setChallengeCookie, setTrustCookie, sha } from './cookies';
import { workspaceAsksAfterSocial } from './enrolled';
import { checkCode, factorForGate } from './factor';
import { sendTwoStepChanged } from './notify';
import { recordSignIn } from './signIns';

/**
 * Every full sign-in goes through here once its first factor passed
 * (password, the email link, Google, GitHub): either the person is signed in
 * now, or, with two-step on (utils/twoStepRules.ts challengeNeeded), a
 * waiting sign-in is kept and the browser is asked for a code
 * (POST /api/auth/two-step/verify). Nothing is signed in until the code is
 * right: no access or refresh token exists before then.
 */

export type GateResult = { kind: 'signed-in'; accessToken: string } | { kind: 'two-step' } | { kind: 'sso-required' } | { kind: 'deactivated' };

/** The answer a sign-in route sends when the address's domain requires single sign-on (services/sso/policy.ts). */
export const SSO_REQUIRED_ANSWER = { success: false, code: 'sso-required', message: SSO_REQUIRED_MESSAGE } as const;

/** The answer when the workspace's identity provider deactivated this account over SCIM (services/scim/deprovision.ts). */
export const DEACTIVATED_MESSAGE = 'Your organization turned off this account. Ask your workspace owner.';
export const DEACTIVATED_ANSWER = { success: false, code: 'deactivated', message: DEACTIVATED_MESSAGE } as const;

export const publicUser = (user: IUser) => ({
  id: user._id, name: user.name, email: user.email, picture: user.picture, provider: user.provider,
  emailVerified: user.emailVerified, useCase: user.useCase, teamSize: user.teamSize,
});

/** A remembered device holds only for the account's current token version (any "sign out everywhere" kind of event ends it). */
async function trustedHere(req: Request, user: IUser): Promise<boolean> {
  const token = readCookie(req, TRUST_COOKIE);
  if (!token) return false;
  return Boolean(await TrustedDevice.exists({ hash: sha(token), userId: user._id, tv: user.tokenVersion ?? 0, expiresAt: { $gt: new Date() } }));
}

const social = (m: SignInMethod) => m === 'google' || m === 'github';

export async function finishSignIn(req: Request, res: Response, user: IUser, method: SignInMethod, opts: { remember?: boolean; redirect?: unknown; idpMfa?: boolean } = {}): Promise<GateResult> {
  const userId = String(user._id);
  // "Require SSO for this domain": every other way in is refused, except the owner's break-glass password.
  if (method !== 'sso' && !(await checkNonSsoSignIn(user, method)).ok) return { kind: 'sso-required' };
  // Deprovisioned by the workspace's identity provider (SCIM): no way in while the workspace holds the domain.
  if (await scimBlocksSignIn(user)) return { kind: 'deactivated' };
  const factor = await factorForGate(userId);
  if (factor.enabled) {
    const asks = social(method) && !factor.alwaysAsk ? await workspaceAsksAfterSocial(userId) : false;
    if (challengeNeeded(method, factor, asks, await trustedHere(req, user), method === 'sso' && opts.idpMfa === true)) {
      const token = newToken();
      await TwoStepChallenge.create({
        userId: user._id, hash: sha(token), method, remember: opts.remember !== false,
        redirect: safeReturnPath(opts.redirect) ?? null, attempts: 0, expiresAt: new Date(Date.now() + CHALLENGE_MS),
      });
      setChallengeCookie(res, token, CHALLENGE_MS);
      return { kind: 'two-step' };
    }
  }
  const { accessToken, family } = await startSignInFamily(res, user, { remember: opts.remember, sso: method === 'sso' });
  await recordSignIn(req, res, userId, method, family, false);
  return { kind: 'signed-in', accessToken };
}

/** The answer a sign-in route sends when a code is needed. */
export const TWO_STEP_ANSWER = { success: true, twoStep: true, message: TWO_STEP_MESSAGES.prompt } as const;

export interface VerifyAnswer { status: number; body: Record<string, unknown> }

const refuse = (status: number, code: string, message: string): VerifyAnswer => ({ status, body: { success: false, code, message } });

async function waiting(req: Request): Promise<ITwoStepChallenge | null> {
  const token = readCookie(req, CHALLENGE_COOKIE);
  if (!token) return null;
  return TwoStepChallenge.findOne({ hash: sha(token), expiresAt: { $gt: new Date() } }).lean<ITwoStepChallenge>();
}

/** One wrong code: counted on the waiting sign-in; the fifth ends it, so the person starts again from the password. */
async function wrongCode(res: Response, ch: ITwoStepChallenge): Promise<VerifyAnswer> {
  const after = await TwoStepChallenge.findOneAndUpdate({ _id: ch._id }, { $inc: { attempts: 1 } }, { new: true }).lean<ITwoStepChallenge>();
  if (!after || after.attempts >= CHALLENGE_MAX_ATTEMPTS) {
    // The cookie stays until it runs out, so the per-sign-in limiter keeps counting it (middleware/rateLimit.ts twoStepCodeLimiter).
    await TwoStepChallenge.deleteOne({ _id: ch._id });
    return refuse(401, 'restart', 'Too many wrong codes. Sign in again.');
  }
  return refuse(401, 'wrong-code', TWO_STEP_MESSAGES.wrong);
}

async function rememberDevice(req: Request, res: Response, user: IUser): Promise<void> {
  const token = newToken();
  await TrustedDevice.create({ userId: user._id, tv: user.tokenVersion ?? 0, hash: sha(token), label: deviceLabel(req.headers['user-agent']), expiresAt: new Date(Date.now() + TRUST_MS) });
  setTrustCookie(res, token, TRUST_MS);
}

/** POST /api/auth/two-step/verify {code, rememberDevice}: the code (or a recovery code) for the waiting sign-in. */
export async function verifyChallenge(req: Request, res: Response): Promise<VerifyAnswer> {
  const ch = await waiting(req);
  if (!ch) { clearChallengeCookie(res); return refuse(401, 'expired', TWO_STEP_MESSAGES.expired); }
  const user = await User.findById(ch.userId);
  if (!user) { clearChallengeCookie(res); return refuse(401, 'expired', TWO_STEP_MESSAGES.expired); }
  if (user.suspension?.at) return refuse(403, 'suspended', SUSPENDED_SIGNIN);
  const body = (req.body ?? {}) as { code?: unknown; rememberDevice?: unknown };
  const r = await checkCode(String(user._id), body.code, { allowRecovery: true });
  if (!r.ok) return r.locked ? refuse(429, 'locked', TWO_STEP_MESSAGES.locked) : wrongCode(res, ch);
  // The waiting sign-in is used once, even if two right codes race.
  const claimed = await TwoStepChallenge.findOneAndDelete({ _id: ch._id });
  clearChallengeCookie(res);
  if (!claimed) return refuse(401, 'expired', TWO_STEP_MESSAGES.expired);
  // "Require SSO" may have been turned on while the code was awaited (security review 2026-12-11).
  if (ch.method !== 'sso' && !(await checkNonSsoSignIn(user, ch.method)).ok) return refuse(403, 'sso-required', SSO_REQUIRED_MESSAGE);
  if (await scimBlocksSignIn(user)) return refuse(403, 'deactivated', DEACTIVATED_MESSAGE);
  if (body.rememberDevice === true) await rememberDevice(req, res, user);
  const { accessToken, family } = await startSignInFamily(res, user, { remember: ch.remember, sso: ch.method === 'sso' });
  await recordSignIn(req, res, String(user._id), ch.method, family, true);
  if (r.via === 'recovery') void sendTwoStepChanged(String(user._id), 'recovery-used', r.recoveryLeft);
  return {
    status: 200,
    body: { success: true, data: { accessToken, user: publicUser(user), redirect: ch.redirect ?? null, ...(r.via === 'recovery' ? { recoveryLeft: r.recoveryLeft } : {}) } },
  };
}

/** GET /api/auth/two-step/pending: whether this browser has a sign-in waiting for its code (the code page checks before showing). */
export async function pendingChallenge(req: Request): Promise<{ waiting: boolean; method?: SignInMethod }> {
  const ch = await waiting(req);
  return ch ? { waiting: true, method: ch.method } : { waiting: false };
}
