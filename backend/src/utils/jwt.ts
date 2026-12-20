import jwt, { SignOptions } from 'jsonwebtoken';
import { IUser } from '../models/User';
import mongoose from 'mongoose';
import { env } from '../config/env';

export interface TokenPayload {
  userId: string;
  email: string;
  /** Account token version at sign-in (services/tokenVersion). */
  tv?: number;
  /** When the person last proved who they are, in seconds (re-authentication for account deletion). */
  at?: number;
  /** A staff "view as user" sign-in: the staff member's id (services/admin/viewAs.ts). Read only, short. */
  va?: string;
  /** The refresh family this token was issued from: names the sign-in (e.g. whether it came through SSO, services/sso/apiKeyPolicy.ts). */
  fam?: string;
  /** An "Ask Cue" agent run acting as the person (services/agent/internalApi.ts): its run id. Only accepted from this server itself (middleware/authMiddleware.ts). */
  agt?: string;
  /** With `agt`: the approval the person just redeemed (services/agent/confirm.ts). Only such a sign-in reaches a confirm-only route, and only for that approval's own call. */
  agc?: string;
}

const getJWTSecret = (): string => {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET is not defined');
  return secret;
};

function toUserId(user: IUser): string {
  return user._id instanceof mongoose.Types.ObjectId ? user._id.toString() : String(user._id);
}

export const generateAccessToken = (user: IUser, authAt?: Date, family?: string): string => {
  const payload: TokenPayload = { userId: toUserId(user), email: user.email, tv: user.tokenVersion ?? 0, ...(authAt ? { at: Math.floor(authAt.getTime() / 1000) } : {}), ...(family ? { fam: family } : {}) };
  const options: SignOptions = { expiresIn: env.JWT_EXPIRE as SignOptions['expiresIn'] };
  return jwt.sign(payload, getJWTSecret(), options);
};

/**
 * A read-only "view as" sign-in for staff: the person's id and version, the
 * staff member's id in `va`, and a short life. Writes are refused for it by
 * middleware/viewAsGuard.ts; it never gets a refresh token.
 */
export const generateViewAsToken = (user: IUser, staffId: string, minutes: number): string => {
  const payload: TokenPayload = { userId: toUserId(user), email: user.email, tv: user.tokenVersion ?? 0, va: staffId };
  return jwt.sign(payload, getJWTSecret(), { expiresIn: minutes * 60 });
};

/**
 * The sign-in an agent run uses to call Cue's own REST API as the person
 * (services/agent/internalApi.ts), so every gate, limit and role check of
 * the route applies. Short (2 minutes, minted per call), names the run,
 * carries the account's token version (signing out everywhere ends it),
 * accepted only from the loopback address and only on the routes in
 * utils/agentRoutes.ts. Never sent to a browser or to the model.
 */
export const generateAgentToken = (user: { userId: string; email: string; tokenVersion?: number }, runId: string, seconds = 120, confirmationId?: string): string => {
  const payload: TokenPayload = { userId: user.userId, email: user.email, tv: user.tokenVersion ?? 0, agt: runId, ...(confirmationId ? { agc: confirmationId } : {}) };
  return jwt.sign(payload, getJWTSecret(), { expiresIn: seconds });
};

/**
 * Only a sign-in token. Tokens with a purpose (older email-link tokens were
 * signed with this secret too) or no user must never open the app.
 */
export const verifyAccessToken = (token: string): TokenPayload => {
  const decoded = jwt.verify(token, getJWTSecret(), { algorithms: ['HS256'] }) as Partial<TokenPayload> & { purpose?: unknown };
  if (decoded.purpose !== undefined || typeof decoded.userId !== 'string' || !decoded.userId) throw new Error('Not a sign-in token');
  if (decoded.va !== undefined && typeof decoded.va !== 'string') throw new Error('Not a sign-in token');
  if (decoded.fam !== undefined && typeof decoded.fam !== 'string') throw new Error('Not a sign-in token');
  if (decoded.agt !== undefined && (typeof decoded.agt !== 'string' || decoded.va !== undefined)) throw new Error('Not a sign-in token');
  if (decoded.agc !== undefined && (typeof decoded.agc !== 'string' || typeof decoded.agt !== 'string')) throw new Error('Not a sign-in token');
  return decoded as TokenPayload;
};
