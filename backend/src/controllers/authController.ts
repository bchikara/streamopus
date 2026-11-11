import { Request, Response } from 'express';
import { validationResult } from 'express-validator';
import User from '../models/User';
import { logger } from '../utils/logger';
import { generateAccessToken, generateRefreshToken, generateEmailVerificationToken } from '../utils/jwt';
import { sendVerificationEmail } from '../services/emailService';

const ACCESS_TOKEN_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
const REFRESH_TOKEN_MAX_AGE = 30 * 24 * 60 * 60 * 1000;
const EMAIL_VERIFICATION_TTL = 24 * 60 * 60 * 1000;

export function setCookies(res: Response, accessToken: string, refreshToken: string) {
  const sameSite = process.env.NODE_ENV === 'production' ? 'strict' : 'none';
  res.cookie('accessToken', accessToken, {
    httpOnly: true, secure: true, sameSite, maxAge: ACCESS_TOKEN_MAX_AGE, path: '/',
  });
  res.cookie('refreshToken', refreshToken, {
    httpOnly: true, secure: true, sameSite, maxAge: REFRESH_TOKEN_MAX_AGE, path: '/',
  });
}

export const signup = async (req: Request, res: Response) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ success: false, errors: errors.array() });
    }

    const { name, email, password, useCase, teamSize } = req.body;

    const existingUser = await User.findOne({ email: email.toLowerCase() });
    if (existingUser) {
      return res.status(400).json({ success: false, message: 'User with this email already exists' });
    }

    const verificationToken = generateEmailVerificationToken();
    const verificationExpires = new Date(Date.now() + EMAIL_VERIFICATION_TTL);

    const user = await User.create({
      name, email: email.toLowerCase(), password, provider: 'local',
      emailVerified: false, emailVerificationToken: verificationToken,
      emailVerificationExpires: verificationExpires, useCase, teamSize,
    });

    try {
      await sendVerificationEmail(user.email, user.name, verificationToken);
    } catch (emailError) {
      logger.error('Failed to send verification email', emailError as Error);
    }

    res.status(201).json({
      success: true,
      message: 'Registration successful! Please check your email to verify your account.',
      data: { user: { id: user._id, name: user.name, email: user.email, emailVerified: user.emailVerified } },
    });
  } catch (error) {
    logger.error('Signup error', error as Error);
    res.status(500).json({ success: false, message: 'Registration failed. Please try again.', error: (error as Error).message });
  }
};

export const verifyEmail = async (req: Request, res: Response) => {
  try {
    const { token } = req.params;

    if (!token || typeof token !== 'string') {
      return res.status(400).json({ success: false, message: 'Verification token is required' });
    }

    const user = await User.findOne({ emailVerificationToken: token })
      .select('+emailVerificationToken +emailVerificationExpires');

    if (!user) {
      return res.status(400).json({ success: false, message: 'Invalid or expired verification token' });
    }

    if (user.emailVerified) {
      return res.status(200).json({
        success: true, alreadyVerified: true, message: 'Email is already verified',
        data: { user: { id: user._id, name: user.name, email: user.email, emailVerified: user.emailVerified } },
      });
    }

    if (!user.emailVerificationExpires || user.emailVerificationExpires < new Date()) {
      return res.status(400).json({
        success: false, message: 'Verification token has expired. Please request a new verification email.',
      });
    }

    user.emailVerified = true;
    user.emailVerificationToken = undefined;
    user.emailVerificationExpires = undefined;
    await user.save();

    const accessToken = generateAccessToken(user);
    const refreshToken = generateRefreshToken(user);
    setCookies(res, accessToken, refreshToken);

    res.status(200).json({
      success: true, message: 'Email verified successfully!',
      data: {
        user: {
          id: user._id, name: user.name, email: user.email, picture: user.picture,
          emailVerified: user.emailVerified, useCase: user.useCase, teamSize: user.teamSize,
        },
      },
    });
  } catch (error) {
    logger.error('Email verification error', error as Error);
    res.status(500).json({ success: false, message: 'Email verification failed', error: (error as Error).message });
  }
};

export const signin = async (req: Request, res: Response) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ success: false, errors: errors.array() });
    }

    const { email, password } = req.body;

    const user = await User.findOne({ email: email.toLowerCase() }).select('+password');
    if (!user) {
      return res.status(401).json({ success: false, message: 'Invalid email or password' });
    }

    if (!user.password) {
      return res.status(401).json({
        success: false,
        message: `This account was created using ${user.provider}. Please sign in with ${user.provider}.`,
      });
    }

    const isPasswordValid = await user.comparePassword(password);
    if (!isPasswordValid) {
      return res.status(401).json({ success: false, message: 'Invalid email or password' });
    }

    if (!user.emailVerified) {
      return res.status(403).json({
        success: false,
        message: 'Please verify your email before signing in. Check your inbox for the verification link.',
        emailVerified: false,
      });
    }

    const accessToken = generateAccessToken(user);
    const refreshToken = generateRefreshToken(user);
    setCookies(res, accessToken, refreshToken);

    res.status(200).json({
      success: true, message: 'Sign in successful!',
      data: {
        accessToken,
        user: {
          id: user._id, name: user.name, email: user.email, picture: user.picture,
          emailVerified: user.emailVerified, useCase: user.useCase, teamSize: user.teamSize,
        },
      },
    });
  } catch (error) {
    logger.error('Signin error', error as Error);
    res.status(500).json({ success: false, message: 'Sign in failed. Please try again.', error: (error as Error).message });
  }
};
