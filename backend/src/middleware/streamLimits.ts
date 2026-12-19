import expressRateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { RedisRateLimitStore } from './rateLimitStore';

/**
 * Limits for stream listings (each save calls YouTube or Twitch and spends
 * YouTube quota) and drip campaigns (each one schedules many posts). Kept
 * here because middleware/rateLimit.ts is at its 600-line limit; same Redis
 * store, fails open like every limiter.
 */

const ONE_HOUR_MS = 60 * 60 * 1000;

/** Saving, re-sending or removing a listing on the platform, per person. */
export const streamListingLimiter = expressRateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: new RedisRateLimitStore('stream-listing'),
  passOnStoreError: true,
  keyGenerator: (req) => `listing:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, code: 'slow-down', message: 'That is a lot of listing changes in an hour. Try again later.' },
});

/** New, changed or cancelled drips, per person. */
export const dripLimiter = expressRateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: new RedisRateLimitStore('social-drip'),
  passOnStoreError: true,
  keyGenerator: (req) => `drip:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, code: 'slow-down', message: 'That is a lot of drip changes in an hour. Try again later.' },
});
