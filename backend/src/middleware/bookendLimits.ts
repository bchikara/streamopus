import expressRateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { RedisRateLimitStore } from './rateLimitStore';

/**
 * Limits for a show's intro and outro (controllers/bookendController.ts). Kept here because
 * middleware/rateLimit.ts is at its 600-line limit; same Redis store, fails open like every limiter.
 * Saving reads each file with ffprobe; a preview runs ffmpeg in the request.
 */

const ONE_HOUR_MS = 60 * 60 * 1000;

export const bookendSaveLimiter = expressRateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: new RedisRateLimitStore('bookend-save'),
  passOnStoreError: true,
  keyGenerator: (req) => `bksave:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, code: 'slow-down', message: 'That is a lot of changes to the intro and outro. Try again later.' },
});

export const bookendPreviewLimiter = expressRateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: new RedisRateLimitStore('bookend-preview'),
  passOnStoreError: true,
  keyGenerator: (req) => `bkprev:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, code: 'slow-down', message: 'That is a lot of previews in an hour. Try again later.' },
});
