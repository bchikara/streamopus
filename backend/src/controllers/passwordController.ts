import { Request, Response } from 'express';
import User from '../models/User';
import { logger } from '../utils/logger';
import { newOneTimeToken, hashOneTimeToken } from '../utils/oneTimeToken';
import { sendPasswordResetEmail } from '../services/emailService';
import { deleteAccountWithContents } from '../services/accountDeletion';
import { BillingRefusal } from '../services/billing/billingAccount';
import { forgetTokenVersion } from '../services/tokenVersion';
import { clearSignInCookies, endAllSignIns } from '../services/signInSession';

export const forgotPassword = async (req: Request, res: Response) => {
  try {
    const { email } = req.body;
    if (!email) {
      return res.status(400).json({ success: false, message: 'Email is required' });
    }

    const user = await User.findOne({ email: email.toLowerCase() });
    if (!user) {
      return res.status(200).json({
        success: true,
        message: 'If an account exists with this email, a password reset link has been sent.',
      });
    }

    // Same answer for accounts that sign in with Google or GitHub, so this
    // cannot be used to learn how (or whether) someone is signed up.
    if (user.provider !== 'local') {
      return res.status(200).json({ success: true, message: 'If an account exists with this email, a password reset link has been sent.' });
    }

    const { token: resetToken, hash } = newOneTimeToken();
    user.passwordResetToken = hash;
    user.passwordResetExpires = new Date(Date.now() + 60 * 60 * 1000);
    await user.save();

    try {
      await sendPasswordResetEmail(user.email, user.name, resetToken);
    } catch (emailError) {
      logger.error('Failed to send password reset email', emailError as Error);
      return res.status(500).json({ success: false, message: 'Failed to send password reset email' });
    }

    res.status(200).json({ success: true, message: 'If an account exists with this email, a password reset link has been sent.' });
  } catch (error: unknown) {
    logger.error('Forgot password error', error as Error);
    res.status(500).json({ success: false, message: 'Failed to process password reset request' });
  }
};

export const resetPassword = async (req: Request, res: Response) => {
  try {
    const { token, password } = req.body as { token?: unknown; password?: unknown };
    if (typeof token !== 'string' || typeof password !== 'string' || !token || !password) {
      return res.status(400).json({ success: false, message: 'Token and new password are required' });
    }
    if (password.length < 8) {
      return res.status(400).json({ success: false, message: 'Password must be at least 8 characters' });
    }

    const user = await User.findOne({
      passwordResetToken: hashOneTimeToken(token),
      passwordResetExpires: { $gt: Date.now() },
    }).select('+passwordResetToken +passwordResetExpires');

    if (!user) {
      return res.status(400).json({ success: false, message: 'Invalid or expired password reset token' });
    }

    user.password = password;
    user.passwordResetToken = undefined;
    user.passwordResetExpires = undefined;
    // A new password signs out every device, including any stolen session.
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    await user.save();
    forgetTokenVersion(String(user._id));
    await endAllSignIns(String(user._id));

    res.status(200).json({ success: true, message: 'Password reset successful! You can now sign in with your new password.' });
  } catch (error: unknown) {
    logger.error('Reset password error', error as Error);
    res.status(500).json({ success: false, message: 'Failed to reset password' });
  }
};

/** Deletes the account and everything in it (services/accountDeletion), then signs out. */
export const deleteAccount = async (req: Request, res: Response) => {
  try {
    const userId = req.user?.userId;
    const result = userId ? await deleteAccountWithContents(String(userId)) : null;
    if (!result) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    await endAllSignIns(String(userId));
    clearSignInCookies(res);
    return res.status(200).json({ success: true, message: 'Account deleted successfully' });
  } catch (error: unknown) {
    if (error instanceof BillingRefusal) return res.status(error.status).json({ success: false, message: error.message });
    logger.error('Delete account error', error as Error);
    return res.status(500).json({ success: false, message: 'Failed to delete account' });
  }
};
