import { Request, Response, NextFunction } from 'express';
import { verifyAccessToken } from '../utils/jwt';
import { logger } from '../utils/logger';
import User from '../models/User';
import { tokenStillValid } from '../services/tokenVersion';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- global augmentation of Express.Request has no ES-module equivalent
  namespace Express {
    interface Request {
      user?: { userId: string; email: string; /** ms; when this sign-in last proved who the person is. */ authAt?: number };
    }
  }
}

function extractToken(req: Request): string | undefined {
  if (req.cookies?.accessToken) return req.cookies.accessToken;
  if (req.headers.authorization?.startsWith('Bearer')) {
    return req.headers.authorization.split(' ')[1];
  }
  return undefined;
}

export const protect = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const token = extractToken(req);

    if (!token) {
      // `code` tells the browser whether renewing could help (frontend lib/auth/sessionRules.ts).
      res.status(401).json({ success: false, code: 'signed-out', message: 'Not authorized. Please sign in.' });
      return;
    }

    try {
      const decoded = verifyAccessToken(token);
      if (!(await tokenStillValid(decoded.userId, decoded.tv))) throw new Error('Signed out');
      req.user = { userId: decoded.userId, email: decoded.email, ...(typeof decoded.at === 'number' ? { authAt: decoded.at * 1000 } : {}) };
    } catch {
      res.status(401).json({ success: false, code: 'token-expired', message: 'Invalid or expired token. Please sign in again.' });
      return;
    }
    next();
  } catch (error) {
    logger.error('Auth middleware error', error as Error);
    res.status(500).json({ success: false, message: 'Authentication failed' });
  }
};

export const requireEmailVerification = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Not authorized' });
      return;
    }

    const user = await User.findById(req.user.userId);

    if (!user) {
      res.status(404).json({ success: false, message: 'User not found' });
      return;
    }

    if (!user.emailVerified) {
      res.status(403).json({ success: false, message: 'Please verify your email to access this resource', emailVerified: false });
      return;
    }

    next();
  } catch (error) {
    logger.error('Email verification middleware error', error as Error);
    res.status(500).json({ success: false, message: 'Verification check failed' });
  }
};

export const optionalAuth = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const token = extractToken(req);
    if (token) {
      try {
        const decoded = verifyAccessToken(token);
        if (await tokenStillValid(decoded.userId, decoded.tv)) req.user = { userId: decoded.userId, email: decoded.email };
      } catch {
        // Invalid token — continue without user attached
      }
    }
    next();
  } catch {
    next();
  }
};
