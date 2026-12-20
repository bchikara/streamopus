import { Request, Response, NextFunction } from 'express';
import { verifyAccessToken } from '../utils/jwt';
import { logger } from '../utils/logger';
import User from '../models/User';
import { tokenStillValid } from '../services/tokenVersion';
import { isStaff } from '../services/support/supportStaff';
import { viewAsAllows } from '../utils/trustRules';
import type { TokenPayload } from '../utils/jwt';
import { agentGate } from '../services/agent/confirmGate';
import { setRequestActor } from './requestOrigin';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- global augmentation of Express.Request has no ES-module equivalent
  namespace Express {
    interface Request {
      user?: {
        userId: string; email: string;
        /** ms; when this sign-in last proved who the person is. */ authAt?: number;
        /** A staff member viewing as this person (read only, middleware/viewAsGuard.ts). */ viewAs?: string;
        /** The refresh family of this sign-in (utils/jwt.ts `fam`); absent on older and view-as tokens. */ family?: string;
        /** An "Ask Cue" agent run acting as this person (utils/jwt.ts `agt`), from this server only. */ agentRunId?: string;
      };
    }
  }
}

/** The sign-in token of a request: the cookie first, else the Bearer header. Shared with middleware/viewAsGuard.ts so both read the same token. */
export function extractToken(req: Request): string | undefined {
  if (req.cookies?.accessToken) return req.cookies.accessToken;
  if (req.headers.authorization?.startsWith('Bearer')) {
    return req.headers.authorization.split(' ')[1];
  }
  return undefined;
}

/**
 * Whether a decoded sign-in still holds. A "view as" sign-in (`va`) holds
 * only while its staff member is still staff, works on a suspended account,
 * and only for reads (the global guard refuses writes first; this is the
 * second lock).
 */
export async function signInHolds(decoded: TokenPayload, method: string, path: string): Promise<boolean> {
  if (decoded.va) {
    if (!isStaff(decoded.va) || !viewAsAllows(method, path)) return false;
    return tokenStillValid(decoded.userId, decoded.tv, { viewAs: true });
  }
  return tokenStillValid(decoded.userId, decoded.tv);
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
      const gate = await agentGate(decoded, req);
      if (gate === 'forbidden') {
        res.status(403).json({ success: false, code: 'agent-needs-approval', message: 'Only an action the person approved can do this.' });
        return;
      }
      if (gate !== 'ok' || !(await signInHolds(decoded, req.method, req.originalUrl))) throw new Error('Signed out');
      // Every activity line this request writes says an agent run did it (agent-actor-audit).
      if (decoded.agt) setRequestActor('agent', decoded.agt);
      req.user = { userId: decoded.userId, email: decoded.email, ...(typeof decoded.at === 'number' && !decoded.agt ? { authAt: decoded.at * 1000 } : {}), ...(decoded.va ? { viewAs: decoded.va } : {}), ...(decoded.fam ? { family: decoded.fam } : {}), ...(decoded.agt ? { agentRunId: decoded.agt } : {}) };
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
        if (!decoded.agt && await signInHolds(decoded, req.method, req.originalUrl)) req.user = { userId: decoded.userId, email: decoded.email, ...(decoded.va ? { viewAs: decoded.va } : {}) };
      } catch {
        // Invalid token — continue without user attached
      }
    }
    next();
  } catch {
    next();
  }
};
