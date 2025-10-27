import jwt, { SignOptions } from 'jsonwebtoken';
import { IUser } from '../models/User';
import mongoose from 'mongoose';

interface TokenPayload {
  userId: string;
  email: string;
}

const getJWTSecret = (): string => {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET is not defined');
  }
  return secret;
};

const getJWTRefreshSecret = (): string => {
  const secret = process.env.JWT_REFRESH_SECRET;
  if (!secret) {
    throw new Error('JWT_REFRESH_SECRET is not defined');
  }
  return secret;
};

export const generateAccessToken = (user: IUser): string => {
  const userId = user._id instanceof mongoose.Types.ObjectId
    ? user._id.toString()
    : String(user._id);

  const payload: TokenPayload = {
    userId,
    email: user.email,
  };

  const expiresIn = (process.env.JWT_EXPIRE || '7d') as any;
  const options: SignOptions = {
    expiresIn,
  };

  return jwt.sign(payload, getJWTSecret(), options);
};

export const generateRefreshToken = (user: IUser): string => {
  const userId = user._id instanceof mongoose.Types.ObjectId
    ? user._id.toString()
    : String(user._id);

  const payload: TokenPayload = {
    userId,
    email: user.email,
  };

  const expiresIn = (process.env.JWT_REFRESH_EXPIRE || '30d') as any;
  const options: SignOptions = {
    expiresIn,
  };

  return jwt.sign(payload, getJWTRefreshSecret(), options);
};

export const verifyAccessToken = (token: string): TokenPayload => {
  return jwt.verify(token, getJWTSecret()) as TokenPayload;
};

export const verifyRefreshToken = (token: string): TokenPayload => {
  return jwt.verify(token, getJWTRefreshSecret()) as TokenPayload;
};

export const generateEmailVerificationToken = (): string => {
  const options: SignOptions = {
    expiresIn: '24h',
  };

  return jwt.sign(
    { purpose: 'email-verification', random: Math.random() },
    getJWTSecret(),
    options
  );
};

export const generatePasswordResetToken = (): string => {
  const options: SignOptions = {
    expiresIn: '1h',
  };

  return jwt.sign(
    { purpose: 'password-reset', random: Math.random() },
    getJWTSecret(),
    options
  );
};
