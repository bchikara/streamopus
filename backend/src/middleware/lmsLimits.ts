import expressRateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { RedisRateLimitStore } from './rateLimitStore';

/**
 * Limits for Export for LMS (routes/lmsRoutes.ts). Kept here because
 * middleware/rateLimit.ts is at its 600-line limit; same Redis store with its
 * own prefixes, fails open like every limiter.
 */

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;

/** Making packages, per person: each downloads a video and writes a zip. */
export const lmsPackageLimiter = expressRateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: new RedisRateLimitStore('lms-make'),
  passOnStoreError: true,
  keyGenerator: (req) => `lmsmake:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, code: 'slow-down', message: 'That is a lot of LMS packages in an hour. Use the ones you have, or try again later.' },
});

/**
 * The public stream link, per connection. A class behind one school network
 * shares an address, and a player asks again on each reload or seek after
 * the signed link ends, so the ceiling is high; it only stops a script walking tokens.
 */
export const lmsStreamLimiter = expressRateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 1500,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: new RedisRateLimitStore('lms-stream'),
  passOnStoreError: true,
  keyGenerator: (req) => `lmsstream:${ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, code: 'slow-down', message: 'Too many requests. Try again in a few minutes.' },
});
