import { GraphQLError } from 'graphql';
import { Request, Response } from 'express';
import User, { IUser } from '../../models/User';
import {
  generateAccessToken,
  generateRefreshToken,
  generateEmailVerificationToken,
} from '../../utils/jwt';
import { logger } from '../../utils/logger';
import { sendVerificationEmail } from '../../services/emailService';

interface Context {
  req: Request;
  res: Response;
  user: { userId: string } | null;
}

interface SignupInput {
  name: string;
  email: string;
  password: string;
  useCase?: string;
  teamSize?: string;
}

interface SigninInput {
  email: string;
  password: string;
}

interface UserProfileUpdateInput {
  name?: string;
  bio?: string;
  website?: string;
  twitter?: string;
  instagram?: string;
  linkedin?: string;
  youtube?: string;
  tiktok?: string;
  facebook?: string;
}

const SOCIAL_LINK_FIELDS = ['name', 'bio', 'website', 'twitter', 'instagram', 'linkedin', 'youtube', 'tiktok', 'facebook'];

function mapUserToResponse(user: IUser) {
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    picture: user.picture,
    bio: user.bio,
    emailVerified: user.emailVerified,
    provider: user.provider || 'local',
    socialLinks: {
      website: user.website,
      twitter: user.twitter,
      instagram: user.instagram,
      linkedin: user.linkedin,
      youtube: user.youtube,
      tiktok: user.tiktok,
      facebook: user.facebook,
    },
    useCase: user.useCase,
    teamSize: user.teamSize,
    createdAt: user.createdAt?.toISOString(),
    updatedAt: user.updatedAt?.toISOString(),
  };
}

export const userResolvers = {
  Query: {
    me: async (_: unknown, __: unknown, context: Context) => {
      if (!context.user) {
        throw new GraphQLError('Not authenticated', { extensions: { code: 'UNAUTHENTICATED' } });
      }
      const user = await User.findById(context.user.userId);
      if (!user) {
        throw new GraphQLError('User not found', { extensions: { code: 'NOT_FOUND' } });
      }
      return mapUserToResponse(user);
    },
  },

  Mutation: {
    signup: async (_: unknown, { input }: { input: SignupInput }) => {
      const { name, email, password, useCase, teamSize } = input;
      if (!name || !email || !password) {
        throw new GraphQLError('Please provide all required fields', { extensions: { code: 'BAD_USER_INPUT' } });
      }
      if (password.length < 8) {
        throw new GraphQLError('Password must be at least 8 characters', { extensions: { code: 'BAD_USER_INPUT' } });
      }

      const existing = await User.findOne({ email: email.toLowerCase() });
      if (existing) {
        throw new GraphQLError('User with this email already exists', { extensions: { code: 'BAD_USER_INPUT' } });
      }

      const verificationToken = generateEmailVerificationToken();
      const user = await User.create({
        name,
        email: email.toLowerCase(),
        password,
        provider: 'local',
        emailVerified: false,
        emailVerificationToken: verificationToken,
        emailVerificationExpires: new Date(Date.now() + 24 * 60 * 60 * 1000),
        useCase,
        teamSize,
      });

      try {
        await sendVerificationEmail(user.email, user.name, verificationToken);
      } catch (emailError) {
        logger.error('Failed to send verification email', emailError as Error);
      }

      return {
        success: true,
        message: 'Registration successful! Please check your email to verify your account.',
        user: { id: String(user._id), name: user.name, email: user.email, emailVerified: user.emailVerified },
      };
    },

    verifyEmail: async (_: unknown, { token }: { token: string }) => {
      if (!token || typeof token !== 'string') {
        throw new GraphQLError('Verification token is required', { extensions: { code: 'BAD_USER_INPUT' } });
      }

      const user = await User.findOne({ emailVerificationToken: token })
        .select('+emailVerificationToken +emailVerificationExpires');

      if (!user) {
        throw new GraphQLError('Invalid or expired verification token', { extensions: { code: 'BAD_USER_INPUT' } });
      }

      if (user.emailVerified) {
        return {
          success: true,
          message: 'Email is already verified',
          alreadyVerified: true,
          user: { id: String(user._id), name: user.name, email: user.email, emailVerified: user.emailVerified },
        };
      }

      if (!user.emailVerificationExpires || user.emailVerificationExpires < new Date()) {
        throw new GraphQLError('Verification token has expired. Please request a new verification email.', {
          extensions: { code: 'BAD_USER_INPUT' },
        });
      }

      user.emailVerified = true;
      user.emailVerificationToken = undefined;
      user.emailVerificationExpires = undefined;
      await user.save();

      const accessToken = generateAccessToken(user);
      const refreshToken = generateRefreshToken(user);

      return {
        success: true,
        message: 'Email verified successfully!',
        alreadyVerified: false,
        accessToken,
        refreshToken,
        user: {
          id: String(user._id),
          name: user.name,
          email: user.email,
          picture: user.picture,
          emailVerified: user.emailVerified,
          useCase: user.useCase,
          teamSize: user.teamSize,
        },
      };
    },

    signin: async (_: unknown, { input }: { input: SigninInput }) => {
      const { email, password } = input;
      if (!email || !password) {
        throw new GraphQLError('Email and password are required', { extensions: { code: 'BAD_USER_INPUT' } });
      }

      const user = await User.findOne({ email: email.toLowerCase() }).select('+password');
      if (!user) {
        throw new GraphQLError('Invalid email or password', { extensions: { code: 'UNAUTHENTICATED' } });
      }
      if (!user.password) {
        throw new GraphQLError(
          `This account was created using ${user.provider}. Please sign in with ${user.provider}.`,
          { extensions: { code: 'BAD_USER_INPUT' } }
        );
      }

      const isValid = await user.comparePassword(password);
      if (!isValid) {
        throw new GraphQLError('Invalid email or password', { extensions: { code: 'UNAUTHENTICATED' } });
      }
      if (!user.emailVerified) {
        throw new GraphQLError(
          'Please verify your email before signing in. Check your inbox for the verification link.',
          { extensions: { code: 'FORBIDDEN', emailVerified: false } }
        );
      }

      const accessToken = generateAccessToken(user);
      const refreshToken = generateRefreshToken(user);

      return {
        success: true,
        message: 'Sign in successful!',
        accessToken,
        refreshToken,
        user: {
          id: String(user._id),
          name: user.name,
          email: user.email,
          picture: user.picture,
          emailVerified: user.emailVerified,
          useCase: user.useCase,
          teamSize: user.teamSize,
        },
      };
    },

    resendVerification: async (_: unknown, { email }: { email: string }) => {
      if (!email) {
        throw new GraphQLError('Email is required', { extensions: { code: 'BAD_USER_INPUT' } });
      }

      const user = await User.findOne({ email: email.toLowerCase() })
        .select('+emailVerificationToken +emailVerificationExpires');

      if (!user) {
        throw new GraphQLError('User not found', { extensions: { code: 'NOT_FOUND' } });
      }
      if (user.emailVerified) {
        throw new GraphQLError('Email is already verified', { extensions: { code: 'BAD_USER_INPUT' } });
      }

      const verificationToken = generateEmailVerificationToken();
      user.emailVerificationToken = verificationToken;
      user.emailVerificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);
      await user.save();

      await sendVerificationEmail(user.email, user.name, verificationToken);

      return { success: true, message: 'Verification email sent! Please check your inbox.' };
    },

    logout: async (_: unknown, __: unknown, context: Context) => {
      if (context.res) {
        const cookieBase = { httpOnly: true, secure: process.env.NODE_ENV === 'production', path: '/' } as const;
        context.res.clearCookie('accessToken', { ...cookieBase, sameSite: 'lax' });
        context.res.clearCookie('refreshToken', { ...cookieBase, sameSite: 'strict' });
        context.res.clearCookie('token', { ...cookieBase, sameSite: 'lax' });
      } else {
        logger.error('No response object in context — cannot clear cookies');
      }
      return { success: true, message: 'Logged out successfully' };
    },

    updateProfile: async (_: unknown, { input }: { input: UserProfileUpdateInput }, context: Context) => {
      if (!context.user) {
        throw new GraphQLError('Not authenticated', { extensions: { code: 'UNAUTHENTICATED' } });
      }

      const updateData: Record<string, unknown> = {};
      for (const field of SOCIAL_LINK_FIELDS) {
        const value = input[field as keyof UserProfileUpdateInput];
        if (value !== undefined) updateData[field] = value;
      }

      if (typeof updateData.bio === 'string' && updateData.bio.length > 500) {
        throw new GraphQLError('Bio cannot exceed 500 characters', { extensions: { code: 'BAD_USER_INPUT' } });
      }

      const user = await User.findByIdAndUpdate(
        context.user.userId,
        { $set: updateData },
        { new: true, runValidators: true }
      ).select('-password');

      if (!user) {
        throw new GraphQLError('User not found', { extensions: { code: 'NOT_FOUND' } });
      }

      return mapUserToResponse(user);
    },
  },
};
