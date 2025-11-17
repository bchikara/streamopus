import { Request, Response, NextFunction } from 'express';
import { verifyAccessToken } from '../utils/jwt';
import User from '../models/User';

// Extend Express Request type to include user
declare global {
  namespace Express {
    interface Request {
      user?: {
        userId: string;
        email: string;
      };
    }
  }
}

// @desc    Protect routes - verify JWT token
export const protect = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    let token: string | undefined;
    let tokenSource: string = 'none';

    // Check for token in HTTP-only cookie first
    if (req.cookies && req.cookies.accessToken) {
      token = req.cookies.accessToken;
      tokenSource = 'cookie';
    }
    // Fall back to Authorization header for backwards compatibility
    else if (
      req.headers.authorization &&
      req.headers.authorization.startsWith('Bearer')
    ) {
      token = req.headers.authorization.split(' ')[1];
      tokenSource = 'bearer';
    }

    if (!token) {
      console.log('🔒 [Auth] No token found:', {
        path: req.path,
        cookies: Object.keys(req.cookies || {}),
        hasAuthHeader: !!req.headers.authorization,
        origin: req.headers.origin,
      });

      return res.status(401).json({
        success: false,
        message: 'Not authorized. Please sign in.',
      });
    }

    console.log('🔑 [Auth] Token found:', { source: tokenSource, path: req.path });

    try {
      // Verify token
      const decoded = verifyAccessToken(token);

      // Attach user info to request
      req.user = {
        userId: decoded.userId,
        email: decoded.email,
      };

      next();
    } catch (error) {
      return res.status(401).json({
        success: false,
        message: 'Invalid or expired token. Please sign in again.',
      });
    }
  } catch (error: any) {
    console.error('Auth middleware error:', error);
    res.status(500).json({
      success: false,
      message: 'Authentication failed',
      error: error.message,
    });
  }
};

// @desc    Verify email is confirmed
export const requireEmailVerification = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized',
      });
    }

    // Check if user's email is verified
    const user = await User.findById(req.user.userId);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    if (!user.emailVerified) {
      return res.status(403).json({
        success: false,
        message: 'Please verify your email to access this resource',
        emailVerified: false,
      });
    }

    next();
  } catch (error: any) {
    console.error('Email verification middleware error:', error);
    res.status(500).json({
      success: false,
      message: 'Verification check failed',
      error: error.message,
    });
  }
};

// @desc    Optional auth - attach user if token exists but don't fail
export const optionalAuth = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    let token: string | undefined;

    // Check for token in HTTP-only cookie first
    if (req.cookies && req.cookies.accessToken) {
      token = req.cookies.accessToken;
    }
    // Fall back to Authorization header
    else if (
      req.headers.authorization &&
      req.headers.authorization.startsWith('Bearer')
    ) {
      token = req.headers.authorization.split(' ')[1];
    }

    if (token) {
      try {
        const decoded = verifyAccessToken(token);
        req.user = {
          userId: decoded.userId,
          email: decoded.email,
        };
      } catch (error) {
        // Token invalid but don't fail - just continue without user
      }
    }

    next();
  } catch (error) {
    // Don't fail on errors, just continue
    next();
  }
};
