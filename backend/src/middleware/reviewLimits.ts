import expressRateLimit, { ipKeyGenerator } from 'express-rate-limit';
import type { Request } from 'express';
import { RedisRateLimitStore } from './rateLimitStore';

/**
 * Limits on a review link's password tries and downloads (routes/reviewRoutes.ts).
 * Kept here because middleware/rateLimit.ts is at its 600-line limit; same
 * Redis store with its own names, fails open like every limiter.
 */

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;

const perLink = (req: Request) => `${ipKeyGenerator(req.ip ?? 'unknown')}:${String(req.params.token ?? '').slice(0, 64)}`;

/** Review link password tries (POST /api/review/:token/unlock), per connection and link: each runs bcrypt; 10 in 15 minutes. */
export const reviewUnlockLimiter = expressRateLimit({
  windowMs: FIFTEEN_MINUTES_MS, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false,
  store: new RedisRateLimitStore('review-unlock'), passOnStoreError: true,
  keyGenerator: (req) => `rvpass:${perLink(req)}`,
  message: { success: false, code: 'slow-down', message: 'Too many tries. Wait 15 minutes, then try again.' },
});

/** Review link downloads (GET /api/review/:token/download), per connection and link: 30 an hour. */
export const reviewDownloadLimiter = expressRateLimit({
  windowMs: ONE_HOUR_MS, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false,
  store: new RedisRateLimitStore('review-download'), passOnStoreError: true,
  keyGenerator: (req) => `rvdl:${perLink(req)}`,
  message: { success: false, message: 'Too many downloads from here. Try again later.' },
});
