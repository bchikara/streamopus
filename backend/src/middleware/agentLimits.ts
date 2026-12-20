import expressRateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { RedisRateLimitStore } from './rateLimitStore';

/**
 * Limits for "Ask Cue" (routes/askCueRoutes.ts), per person; same Redis
 * store as every limiter, fails open. The monthly task allowance, the daily
 * cap and the AI budget are enforced by services/agent/budget.ts, not here.
 */

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;

/** Starting runs: each may cost model time. */
export const agentRunLimiter = expressRateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: new RedisRateLimitStore('agent-run'),
  passOnStoreError: true,
  keyGenerator: (req) => `agentrun:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, code: 'slow-down', message: 'That is a lot of Ask Cue tasks in an hour. Try again later.' },
});

/** Approve / decline clicks: each approve may post to a platform. */
export const agentConfirmLimiter = expressRateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: new RedisRateLimitStore('agent-confirm'),
  passOnStoreError: true,
  keyGenerator: (req) => `agentconfirm:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, code: 'slow-down', message: 'That is a lot of approvals at once. Try again in a few minutes.' },
});
