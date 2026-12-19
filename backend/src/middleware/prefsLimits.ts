import expressRateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { RedisRateLimitStore } from './rateLimitStore';

/**
 * Limits for a person's own small settings (keyboard shortcuts, What's new)
 * and for staff writing What's new entries. Kept here because
 * middleware/rateLimit.ts is at its 600-line limit; same Redis store, fails
 * open like every limiter.
 */

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;

const who = (req: { user?: { userId?: string }; ip?: string }): string => req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown');

/** Saving shortcuts: each rebind saves once, so a busy minute of rebinding stays well inside. */
export const prefsWriteLimiter = expressRateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: new RedisRateLimitStore('prefs-write'),
  passOnStoreError: true,
  keyGenerator: (req) => `prefs:${who(req)}`,
  message: { success: false, code: 'slow-down', message: 'That is a lot of changes at once. Try again in a few minutes.' },
});

/** Staff adding or removing What's new entries. */
export const whatsNewStaffLimiter = expressRateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: new RedisRateLimitStore('whatsnew-staff'),
  passOnStoreError: true,
  keyGenerator: (req) => `wnstaff:${who(req)}`,
  message: { success: false, code: 'slow-down', message: 'That is a lot of entries in an hour. Try again later.' },
});
