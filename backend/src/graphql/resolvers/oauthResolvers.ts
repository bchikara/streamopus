import { GraphQLError } from 'graphql';
import { OAuth2Client } from 'google-auth-library';
import axios from 'axios';
import User from '../../models/User';
import { generateAccessToken, generateRefreshToken } from '../../utils/jwt';
import { logger } from '../../utils/logger';

const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

interface GitHubEmail {
  email: string;
  primary: boolean;
  verified: boolean;
}

export const oauthResolvers = {
  Mutation: {
    googleAuth: async (_: unknown, { credential }: { credential: string }) => {
      if (!credential) {
        throw new GraphQLError('Google credential is required', {
          extensions: { code: 'BAD_USER_INPUT' },
        });
      }

      const ticket = await googleClient.verifyIdToken({
        idToken: credential,
        audience: process.env.GOOGLE_CLIENT_ID,
      });
      const payload = ticket.getPayload();

      if (!payload?.email) {
        throw new GraphQLError('Invalid Google token', { extensions: { code: 'BAD_USER_INPUT' } });
      }

      const { email, name, picture, sub: googleId } = payload;
      let user = await User.findOne({ email: email.toLowerCase() });

      if (user) {
        if (user.provider !== 'google') {
          user.provider = 'google';
          user.providerId = googleId;
          user.picture = picture || user.picture;
          user.emailVerified = true;
          await user.save();
        }
      } else {
        user = await User.create({
          name: name || 'Google User',
          email: email.toLowerCase(),
          picture,
          provider: 'google',
          providerId: googleId,
          emailVerified: true,
        });
      }

      const accessToken = generateAccessToken(user);
      const refreshToken = generateRefreshToken(user);

      return {
        success: true,
        message: 'Google authentication successful!',
        accessToken,
        refreshToken,
        user: {
          id: String(user._id),
          name: user.name,
          email: user.email,
          picture: user.picture,
          emailVerified: user.emailVerified,
          provider: user.provider,
          useCase: user.useCase,
          teamSize: user.teamSize,
        },
      };
    },

    githubAuth: async (_: unknown, { code }: { code: string }) => {
      if (!code) {
        throw new GraphQLError('GitHub authorization code is required', {
          extensions: { code: 'BAD_USER_INPUT' },
        });
      }

      const tokenResponse = await axios.post(
        'https://github.com/login/oauth/access_token',
        {
          client_id: process.env.GITHUB_CLIENT_ID,
          client_secret: process.env.GITHUB_CLIENT_SECRET,
          code,
        },
        { headers: { Accept: 'application/json' } }
      );

      const ghAccessToken = tokenResponse.data.access_token;
      if (!ghAccessToken) {
        throw new GraphQLError('Failed to get GitHub access token', { extensions: { code: 'BAD_USER_INPUT' } });
      }

      const authHeader = { Authorization: `Bearer ${ghAccessToken}` };
      const [userResponse, emailResponse] = await Promise.all([
        axios.get('https://api.github.com/user', { headers: authHeader }),
        axios.get('https://api.github.com/user/emails', { headers: authHeader }),
      ]);

      const primaryEmail = (emailResponse.data as GitHubEmail[]).find((e) => e.primary && e.verified);
      if (!primaryEmail) {
        throw new GraphQLError('No verified email found in GitHub account', { extensions: { code: 'BAD_USER_INPUT' } });
      }

      const { email } = primaryEmail;
      const { id: githubId, name, avatar_url } = userResponse.data;

      let user = await User.findOne({ email: email.toLowerCase() });

      if (user) {
        if (user.provider !== 'github') {
          user.provider = 'github';
          user.providerId = githubId.toString();
          user.picture = avatar_url || user.picture;
          user.emailVerified = true;
          await user.save();
        }
      } else {
        user = await User.create({
          name: name || 'GitHub User',
          email: email.toLowerCase(),
          picture: avatar_url,
          provider: 'github',
          providerId: githubId.toString(),
          emailVerified: true,
        });
      }

      const jwtAccessToken = generateAccessToken(user);
      const jwtRefreshToken = generateRefreshToken(user);

      return {
        success: true,
        message: 'GitHub authentication successful!',
        accessToken: jwtAccessToken,
        refreshToken: jwtRefreshToken,
        user: {
          id: String(user._id),
          name: user.name,
          email: user.email,
          picture: user.picture,
          emailVerified: user.emailVerified,
          provider: user.provider,
          useCase: user.useCase,
          teamSize: user.teamSize,
        },
      };
    },

    forgotPassword: async (_: unknown, { email }: { email: string }) => {
      if (!email) {
        throw new GraphQLError('Email is required', { extensions: { code: 'BAD_USER_INPUT' } });
      }

      const { generatePasswordResetToken } = await import('../../utils/jwt');
      const { sendPasswordResetEmail } = await import('../../services/emailService');

      const user = await User.findOne({ email: email.toLowerCase() });
      if (!user) {
        return { success: true, message: 'If an account exists with this email, a password reset link has been sent.' };
      }

      if (user.provider !== 'local') {
        throw new GraphQLError(
          `This account uses ${user.provider} authentication. Please sign in with ${user.provider}.`,
          { extensions: { code: 'BAD_USER_INPUT' } }
        );
      }

      const resetToken = generatePasswordResetToken();
      user.passwordResetToken = resetToken;
      user.passwordResetExpires = new Date(Date.now() + 60 * 60 * 1000);
      await user.save();

      try {
        await sendPasswordResetEmail(user.email, user.name, resetToken);
      } catch (emailError) {
        logger.error('Failed to send password reset email', emailError as Error);
        throw new GraphQLError('Failed to send password reset email', { extensions: { code: 'INTERNAL_SERVER_ERROR' } });
      }

      return { success: true, message: 'Password reset link sent! Please check your email.' };
    },

    resetPassword: async (_: unknown, { token, password }: { token: string; password: string }) => {
      if (!token || !password) {
        throw new GraphQLError('Token and new password are required', { extensions: { code: 'BAD_USER_INPUT' } });
      }
      if (password.length < 8) {
        throw new GraphQLError('Password must be at least 8 characters', { extensions: { code: 'BAD_USER_INPUT' } });
      }

      const user = await User.findOne({
        passwordResetToken: token,
        passwordResetExpires: { $gt: Date.now() },
      }).select('+passwordResetToken +passwordResetExpires');

      if (!user) {
        throw new GraphQLError('Invalid or expired password reset token', { extensions: { code: 'BAD_USER_INPUT' } });
      }

      user.password = password;
      user.passwordResetToken = undefined;
      user.passwordResetExpires = undefined;
      await user.save();

      return { success: true, message: 'Password reset successful! You can now sign in with your new password.' };
    },
  },
};
