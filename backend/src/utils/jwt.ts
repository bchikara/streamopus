import jwt, { SignOptions } from 'jsonwebtoken';
import { IUser } from '../models/User';
import mongoose from 'mongoose';

interface TokenPayload {
  userId: string;
  email: string;
  /** Account token version at sign-in (services/tokenVersion). */
  tv?: number;
}

const getJWTSecret = (): string => {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET is not defined');
  return secret;
};

const getJWTRefreshSecret = (): string => {
  const secret = process.env.JWT_REFRESH_SECRET;
  if (!secret) throw new Error('JWT_REFRESH_SECRET is not defined');
  return secret;
};

function toUserId(user: IUser): string {
  return user._id instanceof mongoose.Types.ObjectId ? user._id.toString() : String(user._id);
}

export const generateAccessToken = (user: IUser): string => {
  const payload: TokenPayload = { userId: toUserId(user), email: user.email, tv: user.tokenVersion ?? 0 };
  const options: SignOptions = { expiresIn: (process.env.JWT_EXPIRE || '7d') as SignOptions['expiresIn'] };
  return jwt.sign(payload, getJWTSecret(), options);
};

export const generateRefreshToken = (user: IUser): string => {
  const payload: TokenPayload = { userId: toUserId(user), email: user.email };
  const options: SignOptions = { expiresIn: (process.env.JWT_REFRESH_EXPIRE || '30d') as SignOptions['expiresIn'] };
  return jwt.sign(payload, getJWTRefreshSecret(), options);
};

/**
 * Only a sign-in token: email-verification and reset tokens share the secret
 * but carry a purpose and no user, and must never open the app.
 */
export const verifyAccessToken = (token: string): TokenPayload => {
  const decoded = jwt.verify(token, getJWTSecret(), { algorithms: ['HS256'] }) as Partial<TokenPayload> & { purpose?: unknown };
  if (decoded.purpose !== undefined || typeof decoded.userId !== 'string' || !decoded.userId) throw new Error('Not a sign-in token');
  return decoded as TokenPayload;
};

export const verifyRefreshToken = (token: string): TokenPayload => {
  return jwt.verify(token, getJWTRefreshSecret()) as TokenPayload;
};

export const generateEmailVerificationToken = (): string => {
  return jwt.sign(
    { purpose: 'email-verification', random: Math.random() },
    getJWTSecret(),
    { expiresIn: '24h' }
  );
};

export const generatePasswordResetToken = (): string => {
  return jwt.sign(
    { purpose: 'password-reset', random: Math.random() },
    getJWTSecret(),
    { expiresIn: '1h' }
  );
};
