import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import RefreshToken from '../models/RefreshToken';
import User, { IUser } from '../models/User';
import { generateAccessToken } from '../utils/jwt';
import { tokenStillValid } from './tokenVersion';
import { logger } from '../utils/logger';

/**
 * Sign-ins: a short access token (15 minutes, JWT) plus a refresh token that
 * renews it. The refresh token is random, single use, kept only as a hash and
 * sent only to /api/auth in an HTTP-only cookie. Each refresh replaces it
 * (rotation); if a used one comes back after the grace period it was copied,
 * so every token of that sign-in is cancelled (OWASP, RFC 9700 4.14.2).
 * A sign-in that is not used for 30 days ends.
 */

const REFRESH_MS = 30 * 24 * 60 * 60 * 1000;
/** Two tabs refreshing at once both send the same token; the second is not theft. */
const REUSE_GRACE_MS = 30 * 1000;
const REFRESH_COOKIE = 'refreshToken';
const REFRESH_PATH = '/api/auth';

const sameSite = () => (process.env.NODE_ENV === 'production' ? 'strict' : 'none') as 'strict' | 'none';
const hashOf = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

function setAccessCookie(res: Response, accessToken: string): void {
  // Lives as long as the sign-in so uploads keep their credentials; the JWT inside expires in 15 minutes.
  res.cookie('accessToken', accessToken, { httpOnly: true, secure: true, sameSite: sameSite(), maxAge: REFRESH_MS, path: '/' });
}

async function issueRefresh(res: Response, userId: string, tv: number, family: string): Promise<void> {
  const token = crypto.randomBytes(32).toString('base64url');
  await RefreshToken.create({ userId, family, hash: hashOf(token), tv, expiresAt: new Date(Date.now() + REFRESH_MS) });
  res.cookie(REFRESH_COOKIE, token, { httpOnly: true, secure: true, sameSite: sameSite(), maxAge: REFRESH_MS, path: REFRESH_PATH });
}

/** Signs the user in on this browser: sets both cookies and returns the access token for bearer calls. */
export async function startSignIn(res: Response, user: IUser): Promise<string> {
  const accessToken = generateAccessToken(user);
  setAccessCookie(res, accessToken);
  await issueRefresh(res, String(user._id), user.tokenVersion ?? 0, crypto.randomUUID());
  return accessToken;
}

type RefreshResult = { ok: true; accessToken: string } | { ok: false };

/** Swaps the refresh cookie for a new access token and a new refresh token. */
export async function refreshSignIn(req: Request, res: Response): Promise<RefreshResult> {
  const token: unknown = req.cookies?.[REFRESH_COOKIE];
  if (typeof token !== 'string' || !token) return { ok: false };
  const now = new Date();
  // Atomically take an unused token, so two requests cannot both rotate it.
  const doc = await RefreshToken.findOneAndUpdate(
    { hash: hashOf(token), usedAt: { $exists: false }, expiresAt: { $gt: now } },
    { $set: { usedAt: now } },
    { new: true },
  );
  if (!doc) return reuseOrMissing(token, res);

  const user = await User.findById(doc.userId);
  if (!user || !(await tokenStillValid(String(user._id), doc.tv))) {
    await RefreshToken.deleteMany({ family: doc.family });
    return { ok: false };
  }
  const accessToken = generateAccessToken(user);
  setAccessCookie(res, accessToken);
  await issueRefresh(res, String(user._id), doc.tv, doc.family);
  return { ok: true, accessToken };
}

async function reuseOrMissing(token: string, res: Response): Promise<RefreshResult> {
  const used = await RefreshToken.findOne({ hash: hashOf(token) });
  if (!used || used.expiresAt <= new Date()) return { ok: false };
  if (used.usedAt && Date.now() - used.usedAt.getTime() < REUSE_GRACE_MS) {
    // Another tab just rotated it and the browser already holds the new cookie: hand out an access token only.
    const user = await User.findById(used.userId);
    if (!user || !(await tokenStillValid(String(user._id), used.tv))) return { ok: false };
    const accessToken = generateAccessToken(user);
    setAccessCookie(res, accessToken);
    return { ok: true, accessToken };
  }
  logger.warn('Refresh token reused; ending that sign-in', { userId: String(used.userId) });
  await RefreshToken.deleteMany({ family: used.family });
  return { ok: false };
}

/** Signs out this browser: cancels its sign-in and clears both cookies. */
export async function endSignIn(req: Request, res: Response): Promise<void> {
  const token: unknown = req.cookies?.[REFRESH_COOKIE];
  if (typeof token === 'string' && token) {
    const doc = await RefreshToken.findOne({ hash: hashOf(token) }).select('family').lean<{ family: string }>();
    if (doc) await RefreshToken.deleteMany({ family: doc.family });
  }
  clearSignInCookies(res);
}

/** Every sign-in of this account (sign out everywhere, password reset, account deleted). */
export async function endAllSignIns(userId: string): Promise<void> {
  if (mongoose.Types.ObjectId.isValid(userId)) await RefreshToken.deleteMany({ userId });
}

export function clearSignInCookies(res: Response): void {
  const base = { httpOnly: true, secure: true, sameSite: sameSite() } as const;
  res.clearCookie('accessToken', { ...base, path: '/' });
  res.clearCookie(REFRESH_COOKIE, { ...base, path: REFRESH_PATH });
  // Refresh cookies from before rotation were set on the whole site.
  res.clearCookie(REFRESH_COOKIE, { ...base, path: '/' });
}
