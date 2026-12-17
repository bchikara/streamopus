import expressRateLimit, { ipKeyGenerator } from 'express-rate-limit';
import type { Request } from 'express';
import { RedisRateLimitStore } from './rateLimitStore';

/**
 * Limits for live TTS in the studio (controllers/liveTtsController.ts): each line runs a speech model
 * and goes out on stream, so it is the most abuse-prone call of the studio. Per person a short burst
 * and an hourly cap; per session an hourly cap shared by everyone running it. Same Redis store as every
 * limiter (middleware/rateLimitStore.ts counts in process while Redis is down). Kept out of rateLimit.ts
 * (600-line limit).
 */

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const who = (req: Request) => String(req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown'));
const session = (req: Request) => String(req.params.sessionId ?? '').slice(0, 24);
const slowDown = (message: string) => ({ success: false, code: 'slow-down', message });

export const liveTtsBurstLimiter = expressRateLimit({
  windowMs: MINUTE, limit: 6, standardHeaders: 'draft-7', legacyHeaders: false,
  store: new RedisRateLimitStore('live-tts-burst'), passOnStoreError: true,
  keyGenerator: (req) => `ltts:m:${who(req)}`,
  message: slowDown('That is a lot of lines in a minute. Wait a moment, then send again.'),
});

export const liveTtsHourLimiter = expressRateLimit({
  windowMs: HOUR, limit: 60, standardHeaders: 'draft-7', legacyHeaders: false,
  store: new RedisRateLimitStore('live-tts-hour'), passOnStoreError: true,
  keyGenerator: (req) => `ltts:h:${who(req)}`,
  message: slowDown('You have sent 60 lines this hour. Try again later.'),
});

export const liveTtsSessionLimiter = expressRateLimit({
  windowMs: HOUR, limit: 120, standardHeaders: 'draft-7', legacyHeaders: false,
  store: new RedisRateLimitStore('live-tts-session'), passOnStoreError: true,
  keyGenerator: (req) => `ltts:s:${session(req)}`,
  message: slowDown('This show has had 120 spoken lines this hour. Try again later.'),
});
