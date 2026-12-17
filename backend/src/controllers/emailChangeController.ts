import { Request, Response } from 'express';
import User from '../models/User';
import { logger } from '../utils/logger';
import { newOneTimeToken, hashOneTimeToken } from '../utils/oneTimeToken';
import { emailInUse, reauthenticate, REAUTH_MESSAGES } from '../services/accountLookup';
import { sendEmailChangeConfirmEmail, sendEmailChangeRequestedEmail, sendEmailChangeTakenEmail, sendEmailChangedEmail } from '../services/authEmails';
import { bumpTokenVersion } from '../services/tokenVersion';
import { endAllSignIns, clearSignInCookies } from '../services/signInSession';
import { addressIsManaged, MANAGED_ADDRESS_MESSAGE } from '../services/sso/managedAddress';
import { EMAIL_CHANGE_SENT, EMAIL_CHANGE_TTL_MS, canonicalEmail, isReservedEmail } from '../utils/authRules';

/**
 * Changing the account's email (docs/AUTH_FLOWS.md):
 * 1. POST /api/auth/email-change {email, password?}: re-authenticate (password,
 *    or a sign-in in the last 10 minutes), then a 1-hour single-use link goes
 *    to the NEW address and a notice to the OLD one. Nothing changes yet.
 *    The answer is the same when the new address already has an account
 *    (that address is told instead), so this does not reveal who is signed up.
 * 2. POST /api/auth/email-change/confirm {token}: the new address is set and
 *    verified, every device is signed out, the old address is told.
 * Google/GitHub accounts without a password keep the address their provider vouches for.
 * An address a workspace's identity provider manages (SCIM, or Require SSO;
 * services/sso/managedAddress.ts) changes only at the provider: both steps
 * refuse it with 409 `managed`, the second one also for a link asked for earlier.
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const requestEmailChange = async (req: Request, res: Response) => {
  try {
    const userId = String(req.user!.userId);
    const { email, password } = req.body as { email?: unknown; password?: unknown };
    if (typeof email !== 'string' || email.length > 254 || !EMAIL_RE.test(email.trim()) || isReservedEmail(email)) {
      return res.status(400).json({ success: false, message: 'Enter a valid email address.' });
    }
    const next = canonicalEmail(email);

    const user = await User.findById(userId).select('+password');
    if (!user || user.provider === 'guest') return res.status(404).json({ success: false, message: 'User not found' });
    if (await addressIsManaged(user)) return res.status(409).json({ success: false, code: 'managed', message: MANAGED_ADDRESS_MESSAGE });
    if (!user.password) {
      return res.status(409).json({ success: false, message: 'Your email comes from your Google or GitHub sign-in, so it changes there.' });
    }
    if (next === user.email) return res.status(400).json({ success: false, message: 'That is already your email.' });

    const verdict = await reauthenticate(userId, password, req.user?.authAt);
    if (!verdict) return res.status(404).json({ success: false, message: 'User not found' });
    if (!verdict.ok) return res.status(403).json({ success: false, reauth: verdict.reason, message: REAUTH_MESSAGES[verdict.reason] });

    const sent = { success: true, message: EMAIL_CHANGE_SENT, data: { pendingEmail: next } };
    if (await emailInUse(next)) {
      void sendEmailChangeTakenEmail(next);
      return res.status(200).json(sent);
    }

    const { token, hash } = newOneTimeToken();
    await User.updateOne({ _id: user._id }, { $set: { pendingEmail: next, emailChangeToken: hash, emailChangeExpires: new Date(Date.now() + EMAIL_CHANGE_TTL_MS) } });
    void sendEmailChangeConfirmEmail(next, user.name, token);
    void sendEmailChangeRequestedEmail(user.email, user.name, next);
    res.status(200).json(sent);
  } catch (error: unknown) {
    logger.error('Email change request error', error as Error);
    res.status(500).json({ success: false, message: 'Could not start the email change. Try again.' });
  }
};

export const confirmEmailChange = async (req: Request, res: Response) => {
  try {
    const { token } = req.body as { token?: unknown };
    if (typeof token !== 'string' || token.length < 10 || token.length > 200) {
      return res.status(400).json({ success: false, code: 'invalid', message: 'This link is not valid.' });
    }
    // Claim atomically: single use even if the link is opened twice at once.
    const user = await User.findOneAndUpdate(
      { emailChangeToken: hashOneTimeToken(token), emailChangeExpires: { $gt: new Date() } },
      { $unset: { emailChangeToken: 1, emailChangeExpires: 1 } },
    ).select('+pendingEmail');
    if (!user || !user.pendingEmail) {
      return res.status(400).json({ success: false, code: 'expired', message: 'This link has expired or was already used.' });
    }
    if (await addressIsManaged(user)) {
      await User.updateOne({ _id: user._id }, { $unset: { pendingEmail: 1 } });
      return res.status(409).json({ success: false, code: 'managed', message: MANAGED_ADDRESS_MESSAGE });
    }
    const oldEmail = user.email;
    const next = user.pendingEmail;
    if (await emailInUse(next)) {
      await User.updateOne({ _id: user._id }, { $unset: { pendingEmail: 1 } });
      return res.status(409).json({ success: false, code: 'taken', message: 'That address now belongs to another account.' });
    }
    await User.updateOne({ _id: user._id }, { $set: { email: next, emailVerified: true }, $unset: { pendingEmail: 1 } });
    await bumpTokenVersion(String(user._id));
    await endAllSignIns(String(user._id));
    clearSignInCookies(res);
    void sendEmailChangedEmail(oldEmail, user.name, next);
    res.status(200).json({ success: true, message: 'Your email is changed. Sign in with the new address.', data: { email: next } });
  } catch (error: unknown) {
    logger.error('Email change confirm error', error as Error);
    res.status(500).json({ success: false, message: 'Could not change the email. Try again.' });
  }
};
