import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env';
import { logger } from '../utils/logger';

/**
 * Which sites may call the API with the person's sign-in. Production: only
 * the configured app address(es). Development also allows localhost and
 * private network addresses (a phone on the same Wi-Fi). Shared by CORS and
 * the cross-site request check below.
 */
const CONFIGURED = env.FRONTEND_URL.split(',').map((s) => s.trim()).filter(Boolean);
const DEV = env.NODE_ENV !== 'production';

export function isAllowedOrigin(origin: string): boolean {
  if (CONFIGURED.includes(origin)) return true;
  if (!DEV) return false;
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)
    || /^https?:\/\/(192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(:\d+)?$/.test(origin);
}

/**
 * Where a request says it came from: Origin, else the Referer's origin. A
 * Referer that is not a URL counts as a foreign site ('invalid'), not a 500.
 */
export function requestOrigin(origin: string | undefined, referer: string | undefined): string | undefined {
  if (origin) return origin;
  if (!referer) return undefined;
  try { return new URL(referer).origin; } catch { return 'invalid'; }
}

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Cross-site request forgery: a change sent with the sign-in cookie from a
 * page on another site is refused (OWASP's origin check). Requests that sign
 * in with an Authorization header are not at risk (another site cannot set
 * it), and server-to-server calls send no Origin.
 *
 * SameSite does not stop this on its own: every subdomain of COOKIE_DOMAIN is
 * the same site, so a page on another subdomain would carry the cookies. The
 * origin list is what refuses it, for the refresh cookie as for the access one
 * (docs/security/COOKIE_DOMAIN_REVIEW.md).
 */
export function rejectCrossSite(req: Request, res: Response, next: NextFunction): void {
  if (SAFE.has(req.method) || !(req.cookies?.accessToken || req.cookies?.refreshToken)) return next();
  // One-click unsubscribe is authorised by the signed token in its address, never by the cookie (routes/emailRoutes.ts).
  if (req.path.startsWith('/api/email/unsubscribe/')) return next();
  // The SAML ACS is posted by the identity provider's page (another site) and reads no sign-in cookie (services/sso/saml.ts).
  if (req.method === 'POST' && /^\/api\/auth\/sso\/saml\/[a-f0-9]{24}\/acs$/.test(req.path)) return next();
  const origin = requestOrigin(req.headers.origin, req.headers.referer);
  if (!origin || isAllowedOrigin(origin)) return next();
  logger.warn('Cross-site request refused', { origin, path: req.path, method: req.method });
  res.status(403).json({ success: false, message: 'This request came from another site and was refused.' });
}
