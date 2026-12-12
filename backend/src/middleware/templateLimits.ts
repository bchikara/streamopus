import expressRateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { RedisRateLimitStore } from './rateLimitStore';

/**
 * Limits for the workspace templates library (routes/workspaceTemplateRoutes.ts).
 * Kept here because middleware/rateLimit.ts is at its 600-line limit; same
 * Redis store with its own prefix, fails open like every limiter.
 */

const ONE_HOUR_MS = 60 * 60 * 1000;

/** Sharing and removing shared templates, per person: each share copies a whole setup. */
export const templateShareLimiter = expressRateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: new RedisRateLimitStore('tpl-share'),
  passOnStoreError: true,
  keyGenerator: (req) => `tplshare:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, code: 'slow-down', message: 'That is a lot of template changes in an hour. Try again later.' },
});
