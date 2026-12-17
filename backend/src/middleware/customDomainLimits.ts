import expressRateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { RedisRateLimitStore } from './rateLimitStore';

/**
 * Limits for white label and custom domains (adv-white-label,
 * adv-cdn-custom). Kept here because middleware/rateLimit.ts is at its
 * 600-line limit; same Redis store, fails open like every limiter.
 */

const ONE_MINUTE_MS = 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;

type Req = { user?: { userId?: string }; ip?: string };
const who = (req: Req): string => req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown');
const ip = (req: Req): string => ipKeyGenerator(req.ip ?? 'unknown');

function limiter(name: string, windowMs: number, limit: number, key: (req: Req) => string, message: string) {
  return expressRateLimit({
    windowMs, limit, standardHeaders: 'draft-7', legacyHeaders: false,
    store: new RedisRateLimitStore(name), passOnStoreError: true,
    keyGenerator: (req) => `${name}:${key(req)}`,
    message: { success: false, code: 'slow-down', message },
  });
}

/** Changing white label settings and adding or removing a domain. */
export const brandingAdminLimiter = limiter('branding-admin', ONE_HOUR_MS, 60, who, 'That is a lot of changes in an hour. Try again later.');

/** Checking a domain's DNS records (two DNS lookups each). */
export const domainVerifyLimiter = limiter('domain-verify', ONE_HOUR_MS, 30, who, 'That is a lot of checks in an hour. Wait a few minutes; DNS changes can take a while to show.');

/** The TLS ask endpoint and the web app's host lookup: called by Cue's own proxy and web server, per address. */
export const domainLookupLimiter = limiter('domain-lookup', ONE_MINUTE_MS, 600, ip, 'Too many lookups.');
