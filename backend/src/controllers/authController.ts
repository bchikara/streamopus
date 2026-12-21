import { Request, Response } from 'express';
import { validationResult } from 'express-validator';
import User, { IUser } from '../models/User';
import { logger } from '../utils/logger';
import { track } from '../services/analytics/track';
import { attributeSignup, signupVia } from '../services/growth/attribution';
import { newOneTimeToken, hashOneTimeToken } from '../utils/oneTimeToken';
import { DEACTIVATED_ANSWER, finishSignIn, SSO_REQUIRED_ANSWER, TWO_STEP_ANSWER } from '../services/twoStep/gate';
import { sendAccountExistsEmail, sendVerificationEmail } from '../services/authEmails';
import { findAccountByEmail, burnPasswordCompare } from '../services/accountLookup';
import { safeReturnPath } from '../utils/returnPath';
import { SUSPENDED_SIGNIN } from '../utils/trustRules';
import { SIGNIN_FAILED, SIGNUP_SENT, VERIFY_TTL_MS, canonicalEmail, isReservedEmail, signupAction } from '../utils/authRules';
import { trialEndFrom } from '../utils/billing/entitlement';

const publicUser = (user: IUser) => ({
  id: user._id, name: user.name, email: user.email, picture: user.picture,
  emailVerified: user.emailVerified, useCase: user.useCase, teamSize: user.teamSize,
});

/**
 * A fresh 24-hour verification link for an unverified account; the old one
 * stops working. The page they were heading to (a validated same-site path)
 * is kept with the token, so verifying lands there.
 */
export async function sendFreshVerification(user: IUser, redirect?: unknown): Promise<void> {
  const { token, hash } = newOneTimeToken();
  user.emailVerificationToken = hash;
  user.emailVerificationExpires = new Date(Date.now() + VERIFY_TTL_MS);
  user.emailVerificationRedirect = safeReturnPath(redirect) ?? undefined;
  await user.save();
  try {
    await sendVerificationEmail(user.email, user.name, token);
  } catch (emailError) {
    logger.error('Failed to send verification email', emailError as Error);
  }
}

/**
 * Sign up. The answer is the same whether or not the address already has an
 * account (no enumeration): a new address gets an account and a link, an
 * unverified one a fresh link, any other a note that it already has one.
 */
export const signup = async (req: Request, res: Response) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ success: false, errors: errors.array() });
    }

    const { name, email, password, useCase, teamSize } = req.body;
    const redirect: unknown = (req.body as { redirect?: unknown }).redirect;
    const address = canonicalEmail(String(email));
    if (isReservedEmail(address)) {
      return res.status(400).json({ success: false, message: 'Use a real email address.' });
    }
    const sent = { success: true, message: SIGNUP_SENT, data: { email: address } };

    const existing = await findAccountByEmail(address, '+emailVerificationToken +emailVerificationExpires +emailVerificationRedirect');
    const action = signupAction(existing);
    if (existing && action === 'resend-verification') {
      await sendFreshVerification(existing, redirect);
      return res.status(201).json(sent);
    }
    if (existing) {
      if (existing.provider !== 'guest') void sendAccountExistsEmail(existing.email, existing.name, safeReturnPath(redirect));
      return res.status(201).json(sent);
    }

    const user = await User.create({
      name, email: address, password, provider: 'local',
      emailVerified: false, useCase, teamSize,
      // No free plan: every account starts the 14-day trial (utils/billing/entitlement.ts).
      trialEndsAt: trialEndFrom(new Date()),
      onboarding: { startedAt: new Date() },
    });
    const how = signupVia(await attributeSignup(req, res, user), (req.body as { from?: unknown }).from);
    track(user._id, 'signed_up', { method: 'email', via: how });
    await sendFreshVerification(user, redirect);
    res.status(201).json(sent);
  } catch (error) {
    logger.error('Signup error', error as Error);
    res.status(500).json({ success: false, message: 'Registration failed. Please try again.' });
  }
};

/** Opens a verification link: single use (the hash is cleared), 24 hours, then signs the person in. */
export const verifyEmail = async (req: Request, res: Response) => {
  try {
    const { token } = req.params;
    if (!token || typeof token !== 'string') {
      return res.status(400).json({ success: false, message: 'Verification token is required' });
    }

    const user = await User.findOne({ emailVerificationToken: hashOneTimeToken(token) })
      .select('+emailVerificationToken +emailVerificationExpires +emailVerificationRedirect');
    if (!user) {
      return res.status(400).json({ success: false, code: 'invalid', message: 'This link was already used or is not valid.' });
    }

    if (!user.emailVerificationExpires || user.emailVerificationExpires < new Date()) {
      return res.status(400).json({ success: false, code: 'expired', message: 'This link has expired. Send yourself a new one.' });
    }

    // Claim the link atomically, so two clicks cannot both use it.
    const claimed = await User.findOneAndUpdate(
      { _id: user._id, emailVerificationToken: user.emailVerificationToken },
      { $set: { emailVerified: true }, $unset: { emailVerificationToken: 1, emailVerificationExpires: 1, emailVerificationRedirect: 1 } },
      { new: true },
    );
    if (!claimed) {
      return res.status(400).json({ success: false, code: 'invalid', message: 'This link was already used or is not valid.' });
    }

    track(claimed._id, 'email_verified', {}, { dedupeKey: `${String(claimed._id)}:verified` });
    if (claimed.suspension?.at) return res.status(403).json({ success: false, code: 'suspended', message: SUSPENDED_SIGNIN });
    // Where they were heading when they signed up (checked again by the page, lib/auth/safeRedirect).
    const redirect = safeReturnPath(user.emailVerificationRedirect);
    // The email link is a way in like a password: with two-step on it asks for the code (services/twoStep/gate.ts).
    const gate = await finishSignIn(req, res, claimed, 'email-link', { redirect });
    if (gate.kind === 'sso-required') return res.status(403).json({ ...SSO_REQUIRED_ANSWER, message: `Email verified. ${SSO_REQUIRED_ANSWER.message}` });
    if (gate.kind === 'deactivated') return res.status(403).json(DEACTIVATED_ANSWER);
    if (gate.kind === 'two-step') return res.status(200).json({ ...TWO_STEP_ANSWER, message: 'Email verified. Enter the code from your authenticator app to finish signing in.' });
    res.status(200).json({ success: true, message: 'Email verified successfully!', data: { accessToken: gate.accessToken, user: publicUser(claimed), redirect } });
  } catch (error) {
    logger.error('Email verification error', error as Error);
    res.status(500).json({ success: false, message: 'Email verification failed' });
  }
};

/**
 * Password sign-in. Every failure before the password is proven gets the same
 * message and costs the same bcrypt time. Attempts are capped per mailbox and
 * per connection (middleware/rateLimit signinLimiter, signinIpLimiter).
 */
export const signin = async (req: Request, res: Response) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ success: false, errors: errors.array() });
    }

    const { email, password, rememberMe } = req.body as { email: string; password: string; rememberMe?: unknown };
    const user = await findAccountByEmail(email, '+password');
    if (!user || !user.password || user.provider === 'guest') {
      await burnPasswordCompare(password);
      return res.status(401).json({ success: false, message: SIGNIN_FAILED });
    }

    if (!(await user.comparePassword(password))) {
      return res.status(401).json({ success: false, message: SIGNIN_FAILED });
    }

    // Only after the password is right: saying "verify first" here reveals nothing to a stranger.
    if (!user.emailVerified) {
      return res.status(403).json({
        success: false, emailVerified: false,
        message: 'Verify your email first. We can send you a new link.',
      });
    }

    // Only after the password is right, like the line above (services/trust/suspension.ts).
    if (user.suspension?.at) return res.status(403).json({ success: false, code: 'suspended', message: SUSPENDED_SIGNIN });

    const gate = await finishSignIn(req, res, user, 'password', { remember: rememberMe !== false, redirect: (req.body as { redirect?: unknown }).redirect });
    if (gate.kind === 'two-step') return res.status(200).json(TWO_STEP_ANSWER);
    if (gate.kind === 'sso-required') return res.status(403).json(SSO_REQUIRED_ANSWER);
    if (gate.kind === 'deactivated') return res.status(403).json(DEACTIVATED_ANSWER);
    res.status(200).json({ success: true, message: 'Sign in successful!', data: { accessToken: gate.accessToken, user: publicUser(user) } });
  } catch (error) {
    logger.error('Signin error', error as Error);
    res.status(500).json({ success: false, message: 'Sign in failed. Please try again.' });
  }
};
