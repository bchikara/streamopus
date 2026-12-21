import expressRateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { RedisRateLimitStore } from './rateLimitStore';

/**
 * Limits for show guests and access requests (routes/accessRoutes.ts). Kept here
 * because middleware/rateLimit.ts is at its 600-line limit (and inserting there
 * would renumber every later limiter's Redis key); named stores, fail open.
 */

const ONE_HOUR_MS = 60 * 60 * 1000;

/** Sharing a show with guests sends email: per signed-in person (after protect). */
export const guestInviteLimiter = expressRateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 60,
  standardHeaders: 'draft-7', legacyHeaders: false,
  store: new RedisRateLimitStore('guest-invite'), passOnStoreError: true,
  keyGenerator: (req) => `guestinv:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, message: 'Too many shares in an hour. Try again later.' },
});

/** "Request access" notifies owners and admins: per signed-in person (after protect). */
export const accessRequestLimiter = expressRateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 10,
  standardHeaders: 'draft-7', legacyHeaders: false,
  store: new RedisRateLimitStore('access-request'), passOnStoreError: true,
  keyGenerator: (req) => `accreq:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, message: 'Too many access requests in an hour. Try again later.' },
});
