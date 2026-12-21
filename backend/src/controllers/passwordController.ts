import { Request, Response } from 'express';
import User from '../models/User';
import { logger } from '../utils/logger';
import { newOneTimeToken, hashOneTimeToken } from '../utils/oneTimeToken';
import { sendPasswordChangedEmail, sendPasswordResetEmail } from '../services/authEmails';
import { deleteAccountWithContents } from '../services/accountDeletion';
import { AvatarDeletionRefusal } from '../services/aiAvatar/cleanup';
import { BillingRefusal } from '../services/billing/billingAccount';
import { forgetTokenVersion } from '../services/tokenVersion';
import { clearSignInCookies, endAllSignIns } from '../services/signInSession';
import { findAccountByEmail, reauthenticate, REAUTH_MESSAGES } from '../services/accountLookup';
import { FORGOT_SENT, RESET_TTL_MS } from '../utils/authRules';
import { track } from '../services/analytics/track';

/**
 * Asks for a reset link. Always the same answer (also when sending fails), so
 * it never tells who has an account. Only accounts with a password get a
 * link; Google/GitHub-only and guest accounts get nothing.
 */
export const forgotPassword = async (req: Request, res: Response) => {
  const sent = { success: true, message: FORGOT_SENT };
  try {
    const { email } = req.body as { email?: unknown };
    if (typeof email !== 'string' || !email) {
      return res.status(400).json({ success: false, message: 'Email is required' });
    }

    const user = await findAccountByEmail(email, '+password');
    // No password, no link: Google/GitHub-only accounts add one in Settings (POST /api/auth/password).
    if (!user || user.provider === 'guest' || !user.password) {
      return res.status(200).json(sent);
    }

    const { token: resetToken, hash } = newOneTimeToken();
    await User.updateOne({ _id: user._id }, { $set: { passwordResetToken: hash, passwordResetExpires: new Date(Date.now() + RESET_TTL_MS) } });

    try {
      await sendPasswordResetEmail(user.email, user.name, resetToken);
    } catch (emailError) {
      logger.error('Failed to send password reset email', emailError as Error);
    }
    res.status(200).json(sent);
  } catch (error: unknown) {
    logger.error('Forgot password error', error as Error);
    res.status(500).json({ success: false, message: 'Failed to process password reset request' });
  }
};

/**
 * Sets a new password from a reset link: single use (claimed atomically, so
 * two submits cannot both use it), 1 hour, hashed at rest. Signs out every
 * device and tells the owner by email. The link proves the mailbox, so an
 * unverified address counts as verified afterwards.
 */
export const resetPassword = async (req: Request, res: Response) => {
  try {
    const { token, password } = req.body as { token?: unknown; password?: unknown };
    if (typeof token !== 'string' || typeof password !== 'string' || !token || !password) {
      return res.status(400).json({ success: false, message: 'Token and new password are required' });
    }

    const user = await User.findOneAndUpdate(
      { passwordResetToken: hashOneTimeToken(token), passwordResetExpires: { $gt: new Date() } },
      { $unset: { passwordResetToken: 1, passwordResetExpires: 1, emailVerificationToken: 1, emailVerificationExpires: 1 } },
      { new: true },
    );
    if (!user) {
      return res.status(400).json({ success: false, code: 'expired', message: 'This reset link has expired or was already used. Ask for a new one.' });
    }

    user.password = password;
    const newlyVerified = !user.emailVerified;
    user.emailVerified = true;
    // A new password signs out every device, including any stolen session.
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    await user.save();
    forgetTokenVersion(String(user._id));
    await endAllSignIns(String(user._id));
    void sendPasswordChangedEmail(user.email, user.name);
    if (newlyVerified) track(user._id, 'email_verified', {}, { dedupeKey: `${String(user._id)}:verified` });

    res.status(200).json({ success: true, message: 'Password reset successful! You can now sign in with your new password.' });
  } catch (error: unknown) {
    logger.error('Reset password error', error as Error);
    res.status(500).json({ success: false, message: 'Failed to reset password' });
  }
};

/**
 * Deletes the account and everything in it (services/accountDeletion), then
 * signs out everywhere. Needs re-authentication: the password, or for
 * Google/GitHub-only accounts a sign-in within the last 10 minutes.
 * 403 `reauth` (not 401, which would make the client renew and retry).
 */
export const deleteAccount = async (req: Request, res: Response) => {
  try {
    const userId = req.user?.userId;
    const verdict = userId ? await reauthenticate(String(userId), (req.body as { password?: unknown } | undefined)?.password, req.user?.authAt) : null;
    if (!verdict) return res.status(404).json({ success: false, message: 'User not found' });
    if (!verdict.ok) {
      return res.status(403).json({ success: false, reauth: verdict.reason, message: REAUTH_MESSAGES[verdict.reason] });
    }

    const result = await deleteAccountWithContents(String(userId));
    if (!result) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    await endAllSignIns(String(userId));
    clearSignInCookies(res);
    return res.status(200).json({ success: true, message: 'Account deleted successfully' });
  } catch (error: unknown) {
    if (error instanceof BillingRefusal || error instanceof AvatarDeletionRefusal) return res.status(error.status).json({ success: false, message: error.message });
    logger.error('Delete account error', error as Error);
    return res.status(500).json({ success: false, message: 'Failed to delete account' });
  }
};
