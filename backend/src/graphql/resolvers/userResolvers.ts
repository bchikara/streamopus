import { GraphQLError } from 'graphql';
import { OAuth2Client } from 'google-auth-library';
import axios from 'axios';
import { Request, Response } from 'express';
import User from '../../models/User';
import {
  generateAccessToken,
  generateRefreshToken,
  generateEmailVerificationToken,
  generatePasswordResetToken,
} from '../../utils/jwt';
import {
  sendVerificationEmail,
  sendPasswordResetEmail,
} from '../../services/emailService';

// Initialize Google OAuth client
const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

interface Context {
  req: Request;
  res: Response;
  user: any | null;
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

export const userResolvers = {
  Query: {
    // @desc    Get current user
    // @access  Private
    me: async (_: any, __: any, context: Context) => {
      try {
        if (!context.user) {
          throw new GraphQLError('Not authenticated', {
            extensions: { code: 'UNAUTHENTICATED' },
          });
        }

        const user = await User.findById(context.user.userId);

        if (!user) {
          throw new GraphQLError('User not found', {
            extensions: { code: 'NOT_FOUND' },
          });
        }

        return {
          id: String(user._id),
          name: user.name,
          email: user.email,
          picture: user.picture,
          bio: user.bio,
          emailVerified: user.emailVerified,
          provider: user.provider || 'local', // Fallback to 'local' if null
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
      } catch (error: any) {
        console.error('Get current user error:', error);
        if (error instanceof GraphQLError) throw error;
        throw new GraphQLError('Failed to get user information', {
          extensions: { code: 'INTERNAL_SERVER_ERROR' },
        });
      }
    },
  },

  Mutation: {
    // @desc    Register user & send verification email
    // @access  Public
    signup: async (_: any, { input }: { input: SignupInput }) => {
      try {
        const { name, email, password, useCase, teamSize } = input;

        // Validate required fields
        if (!name || !email || !password) {
          throw new GraphQLError('Please provide all required fields', {
            extensions: { code: 'BAD_USER_INPUT' },
          });
        }

        // Validate password length
        if (password.length < 8) {
          throw new GraphQLError('Password must be at least 8 characters', {
            extensions: { code: 'BAD_USER_INPUT' },
          });
        }

        // Check if user already exists
        const existingUser = await User.findOne({ email: email.toLowerCase() });
        if (existingUser) {
          throw new GraphQLError('User with this email already exists', {
            extensions: { code: 'BAD_USER_INPUT' },
          });
        }

        // Generate email verification token
        const verificationToken = generateEmailVerificationToken();
        const verificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

        // Create user
        const user = await User.create({
          name,
          email: email.toLowerCase(),
          password,
          provider: 'local',
          emailVerified: false,
          emailVerificationToken: verificationToken,
          emailVerificationExpires: verificationExpires,
          useCase,
          teamSize,
        });

        // Send verification email
        try {
          await sendVerificationEmail(user.email, user.name, verificationToken);
        } catch (emailError) {
          console.error('Failed to send verification email:', emailError);
          // Don't fail registration if email fails
        }

        // Return success (don't send tokens yet - user must verify email first)
        return {
          success: true,
          message: 'Registration successful! Please check your email to verify your account.',
          user: {
            id: String(user._id),
            name: user.name,
            email: user.email,
            emailVerified: user.emailVerified,
          },
        };
      } catch (error: any) {
        console.error('Signup error:', error);
        if (error instanceof GraphQLError) throw error;
        throw new GraphQLError('Registration failed. Please try again.', {
          extensions: { code: 'INTERNAL_SERVER_ERROR' },
        });
      }
    },

    // @desc    Verify email address
    // @access  Public
    verifyEmail: async (_: any, { token }: { token: string }) => {
      try {
        if (!token || typeof token !== 'string') {
          throw new GraphQLError('Verification token is required', {
            extensions: { code: 'BAD_USER_INPUT' },
          });
        }

        // Find user with this token (check expiry later to handle already verified case)
        const user = await User.findOne({
          emailVerificationToken: token,
        }).select('+emailVerificationToken +emailVerificationExpires');

        if (!user) {
          throw new GraphQLError('Invalid or expired verification token', {
            extensions: { code: 'BAD_USER_INPUT' },
          });
        }

        // Check if already verified
        if (user.emailVerified) {
          return {
            success: true,
            message: 'Email is already verified',
            alreadyVerified: true,
            user: {
              id: String(user._id),
              name: user.name,
              email: user.email,
              emailVerified: user.emailVerified,
            },
          };
        }

        // Check if token is expired
        if (!user.emailVerificationExpires || user.emailVerificationExpires < new Date()) {
          throw new GraphQLError('Verification token has expired. Please request a new verification email.', {
            extensions: { code: 'BAD_USER_INPUT' },
          });
        }

        // Mark email as verified
        user.emailVerified = true;
        user.emailVerificationToken = undefined;
        user.emailVerificationExpires = undefined;
        await user.save();

        // Generate tokens now that email is verified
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
      } catch (error: any) {
        console.error('Email verification error:', error);
        if (error instanceof GraphQLError) throw error;
        throw new GraphQLError('Email verification failed', {
          extensions: { code: 'INTERNAL_SERVER_ERROR' },
        });
      }
    },

    // @desc    Login user
    // @access  Public
    signin: async (_: any, { input }: { input: SigninInput }) => {
      try {
        const { email, password } = input;

        // Validate required fields
        if (!email || !password) {
          throw new GraphQLError('Email and password are required', {
            extensions: { code: 'BAD_USER_INPUT' },
          });
        }

        // Find user and include password field
        const user = await User.findOne({ email: email.toLowerCase() }).select('+password');

        if (!user) {
          throw new GraphQLError('Invalid email or password', {
            extensions: { code: 'UNAUTHENTICATED' },
          });
        }

        // Check if user registered with OAuth
        if (!user.password) {
          throw new GraphQLError(
            `This account was created using ${user.provider}. Please sign in with ${user.provider}.`,
            { extensions: { code: 'BAD_USER_INPUT' } }
          );
        }

        // Verify password
        const isPasswordValid = await user.comparePassword(password);
        if (!isPasswordValid) {
          throw new GraphQLError('Invalid email or password', {
            extensions: { code: 'UNAUTHENTICATED' },
          });
        }

        // Check if email is verified
        if (!user.emailVerified) {
          throw new GraphQLError(
            'Please verify your email before signing in. Check your inbox for the verification link.',
            { extensions: { code: 'FORBIDDEN', emailVerified: false } }
          );
        }

        // Generate tokens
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
      } catch (error: any) {
        console.error('Signin error:', error);
        if (error instanceof GraphQLError) throw error;
        throw new GraphQLError('Sign in failed. Please try again.', {
          extensions: { code: 'INTERNAL_SERVER_ERROR' },
        });
      }
    },

    // @desc    Resend verification email
    // @access  Public
    resendVerification: async (_: any, { email }: { email: string }) => {
      try {
        if (!email) {
          throw new GraphQLError('Email is required', {
            extensions: { code: 'BAD_USER_INPUT' },
          });
        }

        // Find user
        const user = await User.findOne({ email: email.toLowerCase() }).select(
          '+emailVerificationToken +emailVerificationExpires'
        );

        if (!user) {
          throw new GraphQLError('User not found', {
            extensions: { code: 'NOT_FOUND' },
          });
        }

        if (user.emailVerified) {
          throw new GraphQLError('Email is already verified', {
            extensions: { code: 'BAD_USER_INPUT' },
          });
        }

        // Generate new verification token
        const verificationToken = generateEmailVerificationToken();
        const verificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);

        user.emailVerificationToken = verificationToken;
        user.emailVerificationExpires = verificationExpires;
        await user.save();

        // Send verification email
        await sendVerificationEmail(user.email, user.name, verificationToken);

        return {
          success: true,
          message: 'Verification email sent! Please check your inbox.',
        };
      } catch (error: any) {
        console.error('Resend verification error:', error);
        if (error instanceof GraphQLError) throw error;
        throw new GraphQLError('Failed to resend verification email', {
          extensions: { code: 'INTERNAL_SERVER_ERROR' },
        });
      }
    },

    // @desc    Request password reset
    // @access  Public
    forgotPassword: async (_: any, { email }: { email: string }) => {
      try {
        if (!email) {
          throw new GraphQLError('Email is required', {
            extensions: { code: 'BAD_USER_INPUT' },
          });
        }

        // Find user
        const user = await User.findOne({ email: email.toLowerCase() });

        if (!user) {
          // Don't reveal if user exists or not
          return {
            success: true,
            message: 'If an account exists with this email, a password reset link has been sent.',
          };
        }

        // Check if user uses OAuth
        if (user.provider !== 'local') {
          throw new GraphQLError(
            `This account uses ${user.provider} authentication. Please sign in with ${user.provider}.`,
            { extensions: { code: 'BAD_USER_INPUT' } }
          );
        }

        // Generate password reset token
        const resetToken = generatePasswordResetToken();
        const resetExpires = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

        user.passwordResetToken = resetToken;
        user.passwordResetExpires = resetExpires;
        await user.save();

        // Send password reset email
        try {
          await sendPasswordResetEmail(user.email, user.name, resetToken);
        } catch (emailError) {
          console.error('Failed to send password reset email:', emailError);
          throw new GraphQLError('Failed to send password reset email', {
            extensions: { code: 'INTERNAL_SERVER_ERROR' },
          });
        }

        return {
          success: true,
          message: 'Password reset link sent! Please check your email.',
        };
      } catch (error: any) {
        console.error('Forgot password error:', error);
        if (error instanceof GraphQLError) throw error;
        throw new GraphQLError('Failed to process password reset request', {
          extensions: { code: 'INTERNAL_SERVER_ERROR' },
        });
      }
    },

    // @desc    Reset password
    // @access  Public
    resetPassword: async (_: any, { token, password }: { token: string; password: string }) => {
      try {
        if (!token || !password) {
          throw new GraphQLError('Token and new password are required', {
            extensions: { code: 'BAD_USER_INPUT' },
          });
        }

        if (password.length < 8) {
          throw new GraphQLError('Password must be at least 8 characters', {
            extensions: { code: 'BAD_USER_INPUT' },
          });
        }

        // Find user with valid reset token
        const user = await User.findOne({
          passwordResetToken: token,
          passwordResetExpires: { $gt: Date.now() },
        }).select('+passwordResetToken +passwordResetExpires');

        if (!user) {
          throw new GraphQLError('Invalid or expired password reset token', {
            extensions: { code: 'BAD_USER_INPUT' },
          });
        }

        // Update password
        user.password = password;
        user.passwordResetToken = undefined;
        user.passwordResetExpires = undefined;
        await user.save();

        return {
          success: true,
          message: 'Password reset successful! You can now sign in with your new password.',
        };
      } catch (error: any) {
        console.error('Reset password error:', error);
        if (error instanceof GraphQLError) throw error;
        throw new GraphQLError('Failed to reset password', {
          extensions: { code: 'INTERNAL_SERVER_ERROR' },
        });
      }
    },

    // @desc    Logout user
    // @access  Private
    logout: async (_: any, __: any, context: Context) => {
      try {
        console.log('🚪 Backend logout called');

        // Clear HTTP-only cookies - MUST match the exact options used when setting them
        if (context.res) {
          // Clear accessToken cookie (sameSite: 'lax')
          context.res.clearCookie('accessToken', {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'lax',
            path: '/',
          });

          // Clear refreshToken cookie (sameSite: 'strict')
          context.res.clearCookie('refreshToken', {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'strict',
            path: '/',
          });

          // Also clear any legacy token cookie
          context.res.clearCookie('token', {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'lax',
            path: '/',
          });

          console.log('✅ Server-side cookies cleared (accessToken, refreshToken, token)');
        } else {
          console.error('❌ No response object in context - cannot clear cookies');
        }

        return {
          success: true,
          message: 'Logged out successfully',
        };
      } catch (error: any) {
        console.error('Logout error:', error);
        throw new GraphQLError('Logout failed', {
          extensions: { code: 'INTERNAL_SERVER_ERROR' },
        });
      }
    },

    // @desc    Update user profile
    // @access  Private
    updateProfile: async (_: any, { input }: { input: UserProfileUpdateInput }, context: Context) => {
      try {
        if (!context.user) {
          throw new GraphQLError('Not authenticated', {
            extensions: { code: 'UNAUTHENTICATED' },
          });
        }

        const updateData: any = {};
        const allowedFields = [
          'name',
          'bio',
          'website',
          'twitter',
          'instagram',
          'linkedin',
          'youtube',
          'tiktok',
          'facebook',
        ];

        // Only include allowed fields that are present in input
        allowedFields.forEach((field) => {
          if (input[field as keyof UserProfileUpdateInput] !== undefined) {
            updateData[field] = input[field as keyof UserProfileUpdateInput];
          }
        });

        // Validate bio length
        if (updateData.bio && updateData.bio.length > 500) {
          throw new GraphQLError('Bio cannot exceed 500 characters', {
            extensions: { code: 'BAD_USER_INPUT' },
          });
        }

        // Update user
        const user = await User.findByIdAndUpdate(
          context.user.userId,
          { $set: updateData },
          { new: true, runValidators: true }
        ).select('-password');

        if (!user) {
          throw new GraphQLError('User not found', {
            extensions: { code: 'NOT_FOUND' },
          });
        }

        // Return User object directly (schema expects User!, not ProfileResponse)
        return {
          id: String(user._id),
          name: user.name,
          email: user.email,
          picture: user.picture,
          bio: user.bio,
          provider: user.provider || 'local', // Fallback to 'local' if null
          emailVerified: user.emailVerified,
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
      } catch (error: any) {
        console.error('Update profile error:', error);
        if (error instanceof GraphQLError) throw error;
        throw new GraphQLError('Failed to update profile', {
          extensions: { code: 'INTERNAL_SERVER_ERROR' },
        });
      }
    },

    // @desc    Delete user account
    // @access  Private
    deleteAccount: async (_: any, __: any, context: Context) => {
      try {
        if (!context.user) {
          throw new GraphQLError('Not authenticated', {
            extensions: { code: 'UNAUTHENTICATED' },
          });
        }

        const user = await User.findByIdAndDelete(context.user.userId);

        if (!user) {
          throw new GraphQLError('User not found', {
            extensions: { code: 'NOT_FOUND' },
          });
        }

        return {
          success: true,
          message: 'Account deleted successfully',
        };
      } catch (error: any) {
        console.error('Delete account error:', error);
        if (error instanceof GraphQLError) throw error;
        throw new GraphQLError('Failed to delete account', {
          extensions: { code: 'INTERNAL_SERVER_ERROR' },
        });
      }
    },

    // @desc    Google OAuth signin
    // @access  Public
    googleAuth: async (_: any, { credential }: { credential: string }) => {
      try {
        if (!credential) {
          throw new GraphQLError('Google credential is required', {
            extensions: { code: 'BAD_USER_INPUT' },
          });
        }

        // Verify Google token
        const ticket = await googleClient.verifyIdToken({
          idToken: credential,
          audience: process.env.GOOGLE_CLIENT_ID,
        });

        const payload = ticket.getPayload();

        if (!payload || !payload.email) {
          throw new GraphQLError('Invalid Google token', {
            extensions: { code: 'BAD_USER_INPUT' },
          });
        }

        const { email, name, picture, sub: googleId } = payload;

        // Check if user exists
        let user = await User.findOne({ email: email.toLowerCase() });

        if (user) {
          // User exists - update provider info if needed
          if (user.provider !== 'google') {
            // User signed up with email but now using Google
            user.provider = 'google';
            user.providerId = googleId;
            user.picture = picture || user.picture;
            user.emailVerified = true; // Google accounts are pre-verified
            await user.save();
          }
        } else {
          // Create new user
          user = await User.create({
            name: name || 'Google User',
            email: email.toLowerCase(),
            picture,
            provider: 'google',
            providerId: googleId,
            emailVerified: true, // Google accounts are pre-verified
          });
        }

        // Generate tokens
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
      } catch (error: any) {
        console.error('Google auth error:', error);
        if (error instanceof GraphQLError) throw error;
        throw new GraphQLError('Google authentication failed', {
          extensions: { code: 'INTERNAL_SERVER_ERROR' },
        });
      }
    },

    // @desc    GitHub OAuth signin
    // @access  Public
    githubAuth: async (_: any, { code }: { code: string }) => {
      try {
        if (!code) {
          throw new GraphQLError('GitHub authorization code is required', {
            extensions: { code: 'BAD_USER_INPUT' },
          });
        }

        // Exchange code for access token
        const tokenResponse = await axios.post(
          'https://github.com/login/oauth/access_token',
          {
            client_id: process.env.GITHUB_CLIENT_ID,
            client_secret: process.env.GITHUB_CLIENT_SECRET,
            code,
          },
          {
            headers: {
              Accept: 'application/json',
            },
          }
        );

        const accessToken = tokenResponse.data.access_token;

        if (!accessToken) {
          throw new GraphQLError('Failed to get GitHub access token', {
            extensions: { code: 'BAD_USER_INPUT' },
          });
        }

        // Get user info from GitHub
        const userResponse = await axios.get('https://api.github.com/user', {
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        });

        const githubUser = userResponse.data;

        // Get user emails (GitHub API requires separate call)
        const emailResponse = await axios.get('https://api.github.com/user/emails', {
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        });

        // Find primary or verified email
        const primaryEmail = emailResponse.data.find(
          (email: any) => email.primary && email.verified
        );

        if (!primaryEmail) {
          throw new GraphQLError('No verified email found in GitHub account', {
            extensions: { code: 'BAD_USER_INPUT' },
          });
        }

        const { email } = primaryEmail;
        const { id: githubId, name, avatar_url } = githubUser;

        // Check if user exists
        let user = await User.findOne({ email: email.toLowerCase() });

        if (user) {
          // User exists - update provider info if needed
          if (user.provider !== 'github') {
            user.provider = 'github';
            user.providerId = githubId.toString();
            user.picture = avatar_url || user.picture;
            user.emailVerified = true; // GitHub verified emails are trusted
            await user.save();
          }
        } else {
          // Create new user
          user = await User.create({
            name: name || 'GitHub User',
            email: email.toLowerCase(),
            picture: avatar_url,
            provider: 'github',
            providerId: githubId.toString(),
            emailVerified: true, // GitHub verified emails are trusted
          });
        }

        // Generate tokens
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
      } catch (error: any) {
        console.error('GitHub auth error:', error);
        if (error instanceof GraphQLError) throw error;
        throw new GraphQLError('GitHub authentication failed', {
          extensions: { code: 'INTERNAL_SERVER_ERROR' },
        });
      }
    },
  },
};
