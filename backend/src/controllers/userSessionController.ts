import { Request, Response } from 'express';
import User from '../models/User';
import { logger } from '../utils/logger';
import { generateEmailVerificationToken } from '../utils/jwt';
import { sendVerificationEmail } from '../services/emailService';
import { bumpTokenVersion } from '../services/tokenVersion';

const IS_PROD = process.env.NODE_ENV === 'production';
const COOKIE_BASE = { httpOnly: true, secure: true, path: '/' } as const;

export const resendVerification = async (req: Request, res: Response) => {
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ success: false, message: 'Email is required' });

    const user = await User.findOne({ email: email.toLowerCase() })
      .select('+emailVerificationToken +emailVerificationExpires');

    // The same answer whether or not the address has an account, so this
    // cannot be used to find out who is signed up.
    const sent = { success: true, message: 'If that address has an account waiting to be verified, a new link is on its way.' };
    if (!user || user.emailVerified) return res.status(200).json(sent);

    const verificationToken = generateEmailVerificationToken();
    user.emailVerificationToken = verificationToken;
    user.emailVerificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await user.save();

    await sendVerificationEmail(user.email, user.name, verificationToken);

    res.status(200).json(sent);
  } catch (error: unknown) {
    logger.error('Resend verification error', error as Error);
    res.status(500).json({ success: false, message: 'Failed to resend verification email' });
  }
};

export const logout = async (req: Request, res: Response) => {
  try {
    const sameSite = IS_PROD ? 'strict' : 'none' as const;
    res.clearCookie('accessToken', { ...COOKIE_BASE, sameSite });
    res.clearCookie('refreshToken', { ...COOKIE_BASE, sameSite });
    res.status(200).json({ success: true, message: 'Logged out successfully' });
  } catch (error: unknown) {
    logger.error('Logout error', error as Error);
    res.status(500).json({ success: false, message: 'Logout failed', error: error instanceof Error ? error.message : String(error) });
  }
};

/**
 * Sign out of every device: raise the account's token version so every
 * existing sign-in (other browsers, a stolen token) stops working at once,
 * this one included.
 */
export const logoutEverywhere = async (req: Request, res: Response) => {
  try {
    await bumpTokenVersion(String(req.user!.userId));
    const sameSite = IS_PROD ? 'strict' : 'none' as const;
    res.clearCookie('accessToken', { ...COOKIE_BASE, sameSite });
    res.clearCookie('refreshToken', { ...COOKIE_BASE, sameSite });
    res.status(200).json({ success: true, message: 'Signed out on every device' });
  } catch (error: unknown) {
    logger.error('Logout everywhere error', error as Error);
    res.status(500).json({ success: false, message: 'Could not sign you out everywhere' });
  }
};

export const getCurrentUser = async (req: Request, res: Response) => {
  try {
    const userId = req.user!.userId;
    const user = await User.findById(userId);

    if (!user) return res.status(404).json({ success: false, message: 'User not found' });

    res.status(200).json({
      success: true,
      data: {
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          picture: user.picture,
          emailVerified: user.emailVerified,
          provider: user.provider,
          useCase: user.useCase,
          teamSize: user.teamSize,
          createdAt: user.createdAt,
        },
      },
    });
  } catch (error: unknown) {
    logger.error('Get current user error', error as Error);
    res.status(500).json({ success: false, message: 'Failed to get user information', error: error instanceof Error ? error.message : String(error) });
  }
};
