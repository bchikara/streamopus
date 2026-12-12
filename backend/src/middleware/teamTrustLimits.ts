import expressRateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { RedisRateLimitStore } from './rateLimitStore';

/**
 * Limits for the audit log export and workspace single sign-on
 * (adv-audit-logs, adv-sso). Kept here because middleware/rateLimit.ts is at
 * its 600-line limit; same Redis store, fails open like every limiter.
 */

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;

const who = (req: { user?: { userId?: string }; ip?: string }): string => req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown');
const ip = (req: { ip?: string }): string => ipKeyGenerator(req.ip ?? 'unknown');

function limiter(name: string, windowMs: number, limit: number, key: (req: { user?: { userId?: string }; ip?: string }) => string, message: string) {
  return expressRateLimit({
    windowMs, limit, standardHeaders: 'draft-7', legacyHeaders: false,
    store: new RedisRateLimitStore(name), passOnStoreError: true,
    keyGenerator: (req) => `${name}:${key(req)}`,
    message: { success: false, code: 'slow-down', message },
  });
}

/** Audit log CSV downloads: each one reads up to 10,000 lines. */
export const auditExportLimiter = limiter('audit-export', ONE_HOUR_MS, 20, who, 'That is a lot of downloads in an hour. Try again later.');

/** Starting an SSO sign-in (looks up the address's domain), per connection. */
export const ssoStartLimiter = limiter('sso-start', FIFTEEN_MINUTES_MS, 30, ip, 'Too many sign-in attempts. Wait a few minutes and try again.');

/** Finishing an SSO sign-in (token exchange with the identity provider), per connection. */
export const ssoCallbackLimiter = limiter('sso-callback', FIFTEEN_MINUTES_MS, 30, ip, 'Too many sign-in attempts. Wait a few minutes and try again.');

/** Changing a workspace's SSO settings and domains. */
export const ssoAdminLimiter = limiter('sso-admin', ONE_HOUR_MS, 60, who, 'That is a lot of changes in an hour. Try again later.');

/** Checking a domain's DNS record (each check is a DNS lookup). */
export const ssoVerifyLimiter = limiter('sso-verify', ONE_HOUR_MS, 30, who, 'That is a lot of checks in an hour. Wait a few minutes; DNS changes can take a while to show.');
