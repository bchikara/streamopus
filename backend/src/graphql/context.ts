import { Request, Response } from 'express';
import { verifyAccessToken } from '../utils/jwt';
import User from '../models/User';

export interface GraphQLContext {
  req: Request;
  res: Response;
  user: {
    userId: string;
  } | null;
}

export async function createContext({ req, res }: { req: Request; res: Response }): Promise<GraphQLContext> {
  let user: { userId: string } | null = null;

  try {
    // Get token from Authorization header or cookies
    const authHeader = req.headers.authorization;
    let token: string | null = null;

    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.substring(7);
    } else if (req.cookies?.accessToken) {
      // Check for accessToken cookie (used by REST API)
      token = req.cookies.accessToken;
    } else if (req.cookies?.token) {
      token = req.cookies.token;
    }

    // Verify token if it exists
    if (token) {
      const decoded = verifyAccessToken(token);
      // Verify user still exists
      const userExists = await User.findById(decoded.userId);
      if (userExists) {
        user = { userId: decoded.userId };
      }
    }
  } catch (error) {
    // Token is invalid or expired, user remains null
    // Silent fail - user will be redirected to login by frontend
  }
  return {
    req,
    res,
    user,
  };
}
