import expressRateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { RedisRateLimitStore } from './rateLimitStore';

/**
 * Limits for "Use your phone as a camera" (routes/phoneCameraRoutes.ts).
 * Kept here because middleware/rateLimit.ts is at its 600-line limit; same
 * Redis store with its own prefixes, fails open like every limiter.
 */

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;

/** "Add phone camera" in the studio, per person: each makes a new single-use link. */
export const phoneCameraLinkLimiter = expressRateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: new RedisRateLimitStore('phonecam-link'),
  passOnStoreError: true,
  keyGenerator: (req) => `phonecam:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, code: 'slow-down', message: 'That is a lot of phone camera codes in an hour. Use the one on screen, or try again later.' },
});

/** The phone's own calls (claim, the state poll every 2 s, LiveKit tokens), per connection: a script cannot walk through links. */
export const phoneCameraPhoneLimiter = expressRateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 600,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: new RedisRateLimitStore('phonecam-device'),
  passOnStoreError: true,
  keyGenerator: (req) => `phonecamdev:${ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, code: 'slow-down', message: 'Too many requests from this phone. Try again in a few minutes.' },
});

/** Spending a link, per connection: links are 128 bits, this only keeps the claim route quiet. */
export const phoneCameraClaimLimiter = expressRateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: new RedisRateLimitStore('phonecam-claim'),
  passOnStoreError: true,
  keyGenerator: (req) => `phonecamclaim:${ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, code: 'slow-down', message: 'Too many tries from this phone. Wait a few minutes, then scan the code again.' },
});
