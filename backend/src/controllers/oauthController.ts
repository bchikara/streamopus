import { Request, Response } from 'express';
import { OAuth2Client } from 'google-auth-library';
import axios from 'axios';
import User, { IUser } from '../models/User';
import { generateAccessToken, generateRefreshToken } from '../utils/jwt';
import { logger } from '../utils/logger';

interface GithubEmail {
  email: string;
  primary: boolean;
  verified: boolean;
}

const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

const ACCESS_TOKEN_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
const REFRESH_TOKEN_MAX_AGE = 30 * 24 * 60 * 60 * 1000;

function setCookies(res: Response, accessToken: string, refreshToken: string) {
  const sameSite = process.env.NODE_ENV === 'production' ? 'strict' : 'none';
  res.cookie('accessToken', accessToken, {
    httpOnly: true, secure: true, sameSite, maxAge: ACCESS_TOKEN_MAX_AGE, path: '/',
  });
  res.cookie('refreshToken', refreshToken, {
    httpOnly: true, secure: true, sameSite, maxAge: REFRESH_TOKEN_MAX_AGE, path: '/',
  });
}

/**
 * Signing in with Google or GitHub to an email that already has an account.
 * If that account never proved it owns the email, whoever made it may not be
 * this person, so its password goes: otherwise someone could sign up with a
 * victim's address first and keep a way in after the victim arrives.
 */
async function linkSocial(user: IUser, provider: 'google' | 'github', providerId: string, picture?: string): Promise<void> {
  if (user.provider === provider) return;
  if (!user.emailVerified) user.password = undefined;
  user.provider = provider;
  user.providerId = providerId;
  user.picture = user.picture || picture;
  user.emailVerified = true;
  await user.save();
}

export const googleAuth = async (req: Request, res: Response) => {
  try {
    const { credential } = req.body;
    if (!credential) {
      return res.status(400).json({ success: false, message: 'Google credential is required' });
    }

    // Without our client id the token's audience would go unchecked, and a
    // token issued to any other Google app would sign in here.
    if (!process.env.GOOGLE_CLIENT_ID) {
      return res.status(503).json({ success: false, message: 'Google sign-in is not set up' });
    }
    const ticket = await googleClient.verifyIdToken({
      idToken: credential,
      audience: process.env.GOOGLE_CLIENT_ID,
    });

    const payload = ticket.getPayload();
    if (!payload?.email || payload.email_verified !== true) {
      return res.status(400).json({ success: false, message: 'Invalid Google token' });
    }

    const { email, name, picture, sub: googleId } = payload;

    let user = await User.findOne({ email: email.toLowerCase() });
    if (user) {
      await linkSocial(user, 'google', googleId, picture);
    } else {
      user = await User.create({
        name: name || 'Google User', email: email.toLowerCase(), picture,
        provider: 'google', providerId: googleId, emailVerified: true,
      });
    }

    const accessToken = generateAccessToken(user);
    const refreshToken = generateRefreshToken(user);
    setCookies(res, accessToken, refreshToken);

    res.status(200).json({
      success: true, message: 'Google authentication successful!',
      data: {
        accessToken,
        user: {
          id: user._id, name: user.name, email: user.email, picture: user.picture,
          emailVerified: user.emailVerified, provider: user.provider,
          useCase: user.useCase, teamSize: user.teamSize,
        },
      },
    });
  } catch (error: unknown) {
    logger.error('Google auth error', error as Error);
    res.status(500).json({ success: false, message: 'Google authentication failed' });
  }
};

export const githubAuth = async (req: Request, res: Response) => {
  try {
    const { code } = req.body;
    if (!code) {
      return res.status(400).json({ success: false, message: 'GitHub authorization code is required' });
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

    const accessToken = tokenResponse.data.access_token;
    if (!accessToken) {
      return res.status(400).json({ success: false, message: 'Failed to get GitHub access token' });
    }

    const [userResponse, emailResponse] = await Promise.all([
      axios.get('https://api.github.com/user', { headers: { Authorization: `Bearer ${accessToken}` } }),
      axios.get('https://api.github.com/user/emails', { headers: { Authorization: `Bearer ${accessToken}` } }),
    ]);

    const primaryEmail = (emailResponse.data as GithubEmail[]).find((e) => e.primary && e.verified);
    if (!primaryEmail) {
      return res.status(400).json({ success: false, message: 'No verified email found in GitHub account' });
    }

    const { email } = primaryEmail;
    const { id: githubId, name, avatar_url } = userResponse.data;

    let user = await User.findOne({ email: email.toLowerCase() });
    if (user) {
      await linkSocial(user, 'github', githubId.toString(), avatar_url);
    } else {
      user = await User.create({
        name: name || 'GitHub User', email: email.toLowerCase(), picture: avatar_url,
        provider: 'github', providerId: githubId.toString(), emailVerified: true,
      });
    }

    const jwtAccessToken = generateAccessToken(user);
    const jwtRefreshToken = generateRefreshToken(user);
    setCookies(res, jwtAccessToken, jwtRefreshToken);

    res.status(200).json({
      success: true, message: 'GitHub authentication successful!',
      data: {
        user: {
          id: user._id, name: user.name, email: user.email, picture: user.picture,
          emailVerified: user.emailVerified, provider: user.provider,
          useCase: user.useCase, teamSize: user.teamSize,
        },
      },
    });
  } catch (error: unknown) {
    logger.error('GitHub auth error', error as Error);
    res.status(500).json({ success: false, message: 'GitHub authentication failed' });
  }
};

export const getGithubAuthUrl = (_req: Request, res: Response) => {
  const url = `https://github.com/login/oauth/authorize?client_id=${process.env.GITHUB_CLIENT_ID}&scope=user:email`;
  res.status(200).json({ success: true, data: { url } });
};
