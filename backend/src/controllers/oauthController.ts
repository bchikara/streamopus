import { Request, Response } from 'express';
import { OAuth2Client } from 'google-auth-library';
import axios from 'axios';
import User from '../models/User';
import { generateAccessToken, generateRefreshToken } from '../utils/jwt';

// Initialize Google OAuth client
const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

// @desc    Google OAuth signin
// @route   POST /api/oauth/google
// @access  Public
export const googleAuth = async (req: Request, res: Response) => {
  try {
    const { credential } = req.body;

    if (!credential) {
      return res.status(400).json({
        success: false,
        message: 'Google credential is required',
      });
    }

    // Verify Google token
    const ticket = await googleClient.verifyIdToken({
      idToken: credential,
      audience: process.env.GOOGLE_CLIENT_ID,
    });

    const payload = ticket.getPayload();

    if (!payload || !payload.email) {
      return res.status(400).json({
        success: false,
        message: 'Invalid Google token',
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

    // Set both tokens as HTTP-only cookies
    // ✅ Use sameSite: 'none' in development for cross-origin support (frontend:3000 -> backend:8000)
    // This requires secure: true even in development
    res.cookie('accessToken', accessToken, {
      httpOnly: true,
      secure: true, // Required for sameSite: 'none', works with HTTPS in dev
      sameSite: process.env.NODE_ENV === 'production' ? 'strict' : 'none',
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
      path: '/',
    });

    res.cookie('refreshToken', refreshToken, {
      httpOnly: true,
      secure: true, // Required for sameSite: 'none', works with HTTPS in dev
      sameSite: process.env.NODE_ENV === 'production' ? 'strict' : 'none',
      maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
    });

    res.status(200).json({
      success: true,
      message: 'Google authentication successful!',
      data: {
        accessToken, // Return token for localStorage (Discord approach)
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          picture: user.picture,
          emailVerified: user.emailVerified,
          provider: user.provider,
          useCase: user.useCase,
          teamSize: user.teamSize,
        },
      },
    });
  } catch (error: any) {
    console.error('Google auth error:', error);
    res.status(500).json({
      success: false,
      message: 'Google authentication failed',
      error: error.message,
    });
  }
};

// @desc    GitHub OAuth signin
// @route   POST /api/oauth/github
// @access  Public
export const githubAuth = async (req: Request, res: Response) => {
  try {
    const { code } = req.body;

    if (!code) {
      return res.status(400).json({
        success: false,
        message: 'GitHub authorization code is required',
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
      return res.status(400).json({
        success: false,
        message: 'Failed to get GitHub access token',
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
      return res.status(400).json({
        success: false,
        message: 'No verified email found in GitHub account',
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

    // Set both tokens as HTTP-only cookies
    // ✅ Use sameSite: 'none' in development for cross-origin support (frontend:3000 -> backend:8000)
    // This requires secure: true even in development
    res.cookie('accessToken', jwtAccessToken, {
      httpOnly: true,
      secure: true, // Required for sameSite: 'none', works with HTTPS in dev
      sameSite: process.env.NODE_ENV === 'production' ? 'strict' : 'none',
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
      path: '/',
    });

    res.cookie('refreshToken', jwtRefreshToken, {
      httpOnly: true,
      secure: true, // Required for sameSite: 'none', works with HTTPS in dev
      sameSite: process.env.NODE_ENV === 'production' ? 'strict' : 'none',
      maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
      path: '/',
    });

    res.status(200).json({
      success: true,
      message: 'GitHub authentication successful!',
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
        },
      },
    });
  } catch (error: any) {
    console.error('GitHub auth error:', error);
    res.status(500).json({
      success: false,
      message: 'GitHub authentication failed',
      error: error.message,
    });
  }
};

// @desc    Get GitHub OAuth URL
// @route   GET /api/oauth/github/url
// @access  Public
export const getGithubAuthUrl = (req: Request, res: Response) => {
  const githubAuthUrl = `https://github.com/login/oauth/authorize?client_id=${process.env.GITHUB_CLIENT_ID}&scope=user:email`;

  res.status(200).json({
    success: true,
    data: {
      url: githubAuthUrl,
    },
  });
};
