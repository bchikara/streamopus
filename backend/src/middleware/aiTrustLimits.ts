import expressRateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { RedisRateLimitStore } from './rateLimitStore';

/**
 * Limits for the AI trust routes (voice clone consent, AI activity undo).
 * Kept here because middleware/rateLimit.ts is at its 600-line limit; same
 * Redis store, fails open like every limiter.
 */

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;

/** New voices per person: each may send a consent link to someone. */
export const voiceCreateLimiter = expressRateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: new RedisRateLimitStore('aitrust-voice'),
  passOnStoreError: true,
  keyGenerator: (req) => `voice:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, code: 'slow-down', message: 'That is a lot of new voices in an hour. Try again later.' },
});

/** The public consent page (no sign-in): per connection, so a script cannot walk through tokens. */
export const voiceConsentIpLimiter = expressRateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: new RedisRateLimitStore('aitrust-consent'),
  passOnStoreError: true,
  keyGenerator: (req) => `vconsent:${ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, message: 'Too many requests from this connection. Try again in a few minutes.' },
});

/** Undo from the AI activity log: each one may call a platform. */
export const aiUndoLimiter = expressRateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: new RedisRateLimitStore('aitrust-undo'),
  passOnStoreError: true,
  keyGenerator: (req) => `aiundo:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, code: 'slow-down', message: 'That is a lot of undos at once. Try again in a few minutes.' },
});

/**
 * "Ask the editor" requests per person (services/editAssist): an AI answer
 * counts against the plan only when applied, so this bounds the unapplied ones.
 */
export const editAssistLimiter = expressRateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 40,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: new RedisRateLimitStore('aitrust-assist'),
  passOnStoreError: true,
  keyGenerator: (req) => `assist:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, code: 'slow-down', message: 'That is a lot of requests in an hour. Try again later.' },
});
