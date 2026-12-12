import expressRateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { RedisRateLimitStore } from './rateLimitStore';

/**
 * Limits for the live insights routes (studio live transcript, engagement
 * report). Kept here because middleware/rateLimit.ts is at its 600-line
 * limit; same Redis store with its own prefixes, fails open like every limiter.
 */

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;

/** Mic windows: one every 6 s per person while they talk (150 in 15 minutes). A ceiling, not a working limit. */
export const liveChunkLimiter = expressRateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 250,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: new RedisRateLimitStore('live-chunk'),
  passOnStoreError: true,
  keyGenerator: (req) => `livechunk:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, message: 'Too many transcript chunks. Try again in a few minutes.' },
});

/** Turning it on or off, highlighting lines and reading reports, per signed-in person. */
export const liveActionLimiter = expressRateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 600,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: new RedisRateLimitStore('live-action'),
  passOnStoreError: true,
  keyGenerator: (req) => `liveaction:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, message: 'That is a lot of changes. Try again in a few minutes.' },
});
