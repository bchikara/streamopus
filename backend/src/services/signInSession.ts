import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import RefreshToken from '../models/RefreshToken';
import { TrustedDevice } from '../models/TwoFactor';
import User, { IUser } from '../models/User';
import { generateAccessToken } from '../utils/jwt';
import { tokenStillValid } from './tokenVersion';
import { logger } from '../utils/logger';
import { env } from '../config/env';
import { noteActive } from './lifecycle/activity';
import { refreshAllowed } from './sso/policy';

/**
 * Sign-ins: a short access token (15 minutes, JWT) plus a refresh token that
 * renews it. The refresh token is random, single use, kept only as a hash and
 * sent only to /api/auth in an HTTP-only cookie. Each refresh replaces it
 * (rotation); if a used one comes back after the grace period it was copied,
 * so every token of that sign-in is cancelled (OWASP, RFC 9700 4.14.2).
 * A sign-in that is not used for 30 days ends; without "Remember me" the
 * cookies last one browser session and the sign-in ends after 1 idle day.
 * Every token of a sign-in carries `authAt`, when the person last proved who
 * they are, so account deletion can ask for a recent sign-in.
 *
 * Hosts: with COOKIE_DOMAIN set (app.<domain> and api.<domain>), the access
 * cookie is set on that parent domain so the web app's middleware sees the
 * sign-in too; the refresh cookie stays on the API host (only /api/auth there
 * reads it, and the long-lived secret is not handed to sibling hosts). Every
 * set and clear of the access cookie also expires the host-only copy, so one
 * `accessToken` cookie reaches the API, never two (the 2026-07-20 socket bug).
 * Review: docs/security/COOKIE_DOMAIN_REVIEW.md.
 */

const REFRESH_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_ONLY_MS = 24 * 60 * 60 * 1000;
/** Two tabs refreshing at once both send the same token; the second is not theft. */
const REUSE_GRACE_MS = 30 * 1000;
const REFRESH_COOKIE = 'refreshToken';
const REFRESH_PATH = '/api/auth';

const ACCESS_COOKIE = 'accessToken';

const sameSite = () => (env.NODE_ENV === 'production' ? 'strict' : 'none') as 'strict' | 'none';
/** The shared parent domain of the access cookie, or nothing for the API host only. */
const sharedDomain = (): { domain?: string } => (env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {});
const accessBase = () => ({ httpOnly: true, secure: true, sameSite: sameSite(), path: '/' }) as const;

/** With a shared domain, an access cookie left on the API host from before would be sent beside it: expire it. */
function dropHostOnlyAccess(res: Response): void {
  if (env.COOKIE_DOMAIN) res.clearCookie(ACCESS_COOKIE, accessBase());
}
const hashOf = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

/** Persistent cookies outlive the browser; session cookies (no maxAge) end when it closes. */
const lifetime = (persist: boolean) => (persist ? { maxAge: REFRESH_MS } : {});

function setAccessCookie(res: Response, accessToken: string, persist: boolean): void {
  // Lives as long as the sign-in so uploads keep their credentials; the JWT inside expires in 15 minutes.
  dropHostOnlyAccess(res);
  res.cookie(ACCESS_COOKIE, accessToken, { ...accessBase(), ...sharedDomain(), ...lifetime(persist) });
}

interface Grant { userId: string; tv: number; family: string; authAt: Date; persist: boolean; sso: boolean }

async function issueRefresh(res: Response, g: Grant): Promise<void> {
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + (g.persist ? REFRESH_MS : SESSION_ONLY_MS));
  await RefreshToken.create({ userId: g.userId, family: g.family, hash: hashOf(token), tv: g.tv, authAt: g.authAt, persist: g.persist, expiresAt, ...(g.sso ? { sso: true } : {}) });
  res.cookie(REFRESH_COOKIE, token, { httpOnly: true, secure: true, sameSite: sameSite(), ...lifetime(g.persist), path: REFRESH_PATH });
}

/** Signs the user in on this browser: sets both cookies and returns the access token for bearer calls. */
export async function startSignIn(res: Response, user: IUser, opts: { remember?: boolean } = {}): Promise<string> {
  return (await startSignInFamily(res, user, opts)).accessToken;
}

/**
 * startSignIn, also naming the new sign-in's refresh family (Recent sign-ins can end it, services/twoStep/signIns.ts).
 * `sso` marks a sign-in through single sign-on, which "Require SSO" lets renew (services/sso/policy.ts).
 */
export async function startSignInFamily(res: Response, user: IUser, opts: { remember?: boolean; sso?: boolean } = {}): Promise<{ accessToken: string; family: string }> {
  // Callers answer a suspended account with 403 first; this is the last lock (services/trust/suspension.ts).
  if (user.suspension?.at) throw new Error('Account suspended');
  const authAt = new Date();
  const persist = opts.remember !== false;
  const family = crypto.randomUUID();
  const accessToken = generateAccessToken(user, authAt, family);
  setAccessCookie(res, accessToken, persist);
  await issueRefresh(res, { userId: String(user._id), tv: user.tokenVersion ?? 0, family, authAt, persist, sso: opts.sso === true });
  noteActive(user._id);
  return { accessToken, family };
}

/** The refresh family of this browser's sign-in, or null (to mark "this device" in Recent sign-ins). */
export async function familyOfRequest(req: Request): Promise<string | null> {
  const token: unknown = req.cookies?.[REFRESH_COOKIE];
  if (typeof token !== 'string' || !token) return null;
  const doc = await RefreshToken.findOne({ hash: hashOf(token) }).select('family').lean<{ family: string }>();
  return doc?.family ?? null;
}

/** The persist choice of this browser's sign-in (a sign-in renewed after two-step keeps it). */
export async function persistOfRequest(req: Request): Promise<boolean> {
  const token: unknown = req.cookies?.[REFRESH_COOKIE];
  if (typeof token !== 'string' || !token) return true;
  const doc = await RefreshToken.findOne({ hash: hashOf(token) }).select('persist').lean<{ persist?: boolean }>();
  return doc?.persist !== false;
}

/**
 * Whether this browser's sign-in came through single sign-on (a sign-in renewed after two-step keeps the mark).
 * Only a live token of this same account counts: the cookie is the client's, so another account's SSO token
 * must never lend its mark (security review 2026-12-12).
 */
export async function ssoOfRequest(req: Request, userId: string): Promise<boolean> {
  const token: unknown = req.cookies?.[REFRESH_COOKIE];
  if (typeof token !== 'string' || !token || !mongoose.Types.ObjectId.isValid(userId)) return false;
  const doc = await RefreshToken.findOne({ hash: hashOf(token), userId: new mongoose.Types.ObjectId(userId), expiresAt: { $gt: new Date() } })
    .select('sso').lean<{ sso?: boolean }>();
  return doc?.sso === true;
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
  // "Require SSO" turned on since this sign-in started: only SSO sign-ins and the owner's renew.
  if (!user || !(await tokenStillValid(String(user._id), doc.tv)) || !(await refreshAllowed(user, doc))) {
    await RefreshToken.deleteMany({ family: doc.family });
    return { ok: false };
  }
  // Tokens from before authAt existed count as an old sign-in (createdAt is the rotation, not the sign-in).
  const authAt = doc.authAt ?? new Date(0);
  const persist = doc.persist !== false;
  const accessToken = generateAccessToken(user, authAt, doc.family);
  setAccessCookie(res, accessToken, persist);
  await issueRefresh(res, { userId: String(user._id), tv: doc.tv, family: doc.family, authAt, persist, sso: doc.sso === true });
  noteActive(user._id);
  return { ok: true, accessToken };
}

async function reuseOrMissing(token: string, res: Response): Promise<RefreshResult> {
  const used = await RefreshToken.findOne({ hash: hashOf(token) });
  if (!used || used.expiresAt <= new Date()) return { ok: false };
  if (used.usedAt && Date.now() - used.usedAt.getTime() < REUSE_GRACE_MS) {
    // Another tab just rotated it and the browser already holds the new cookie: hand out an access token only.
    const user = await User.findById(used.userId);
    if (!user || !(await tokenStillValid(String(user._id), used.tv))) return { ok: false };
    if (!(await refreshAllowed(user, used))) {
      await RefreshToken.deleteMany({ family: used.family });
      return { ok: false };
    }
    const accessToken = generateAccessToken(user, used.authAt ?? new Date(0), used.family);
    setAccessCookie(res, accessToken, used.persist !== false);
    return { ok: true, accessToken };
  }
  logger.warn('Refresh token reused; ending that sign-in', { userId: String(used.userId) });
  await RefreshToken.deleteMany({ family: used.family });
  return { ok: false };
}

/**
 * Staff "view as" (services/admin/viewAs.ts): only the access cookie changes,
 * to a short read-only token that lasts this browser session. The refresh
 * cookie stays the staff member's own, so ending the view (or the token
 * running out) is a refresh back to their own sign-in.
 */
export function setViewAsCookie(res: Response, token: string): void {
  setAccessCookie(res, token, false);
}

/** Ends a view-as on this browser: the view-as access cookie goes, the staff member's refresh cookie stays. */
export function clearAccessCookie(res: Response): void {
  res.clearCookie(ACCESS_COOKIE, { ...accessBase(), ...sharedDomain() });
  dropHostOnlyAccess(res);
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
  if (!mongoose.Types.ObjectId.isValid(userId)) return;
  await RefreshToken.deleteMany({ userId });
  // "Remember this device" for two-step ends with them (services/twoStep/gate.ts).
  await TrustedDevice.deleteMany({ userId: new mongoose.Types.ObjectId(userId) });
}

export function clearSignInCookies(res: Response): void {
  const base = { httpOnly: true, secure: true, sameSite: sameSite() } as const;
  res.clearCookie(ACCESS_COOKIE, { ...accessBase(), ...sharedDomain() });
  dropHostOnlyAccess(res);
  res.clearCookie(REFRESH_COOKIE, { ...base, path: REFRESH_PATH });
  // Refresh cookies from before rotation were set on the whole site.
  res.clearCookie(REFRESH_COOKIE, { ...base, path: '/' });
}
