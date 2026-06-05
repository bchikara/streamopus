import { Request, Response } from 'express';
import User from '../models/User';
import { logger } from '../utils/logger';
import { generateEmailVerificationToken } from '../utils/jwt';
import { sendVerificationEmail } from '../services/emailService';

const IS_PROD = process.env.NODE_ENV === 'production';
const COOKIE_BASE = { httpOnly: true, secure: true, path: '/' } as const;

export const resendVerification = async (req: Request, res: Response) => {
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ success: false, message: 'Email is required' });

    const user = await User.findOne({ email: email.toLowerCase() })
      .select('+emailVerificationToken +emailVerificationExpires');

    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    if (user.emailVerified) return res.status(400).json({ success: false, message: 'Email is already verified' });

    const verificationToken = generateEmailVerificationToken();
    user.emailVerificationToken = verificationToken;
    user.emailVerificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await user.save();

    await sendVerificationEmail(user.email, user.name, verificationToken);

    res.status(200).json({ success: true, message: 'Verification email sent! Please check your inbox.' });
  } catch (error: unknown) {
    logger.error('Resend verification error', error as Error);
    res.status(500).json({ success: false, message: 'Failed to resend verification email', error: error instanceof Error ? error.message : String(error) });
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
