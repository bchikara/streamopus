import expressRateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { RedisRateLimitStore } from './rateLimitStore';

/**
 * Limits changed after the first load test (docs/LOAD_TEST.md 5), kept here
 * because middleware/rateLimit.ts is at its 600-line limit. Same Redis store
 * (memory until Redis answers); named stores, so the l-numbered limiters in
 * rateLimit.ts keep their names.
 */

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;

/**
 * Scheduling posts (POST /api/social/posts), per person. One call is one
 * clip to any number of accounts, so bulk scheduling across platforms counts
 * once. 300 calls an hour: a week of clips scheduled one by one in a sitting
 * fits; the heavy-work limit (60 an hour) stays on retries and the Publisher run.
 */
export const postScheduleLimiter = expressRateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: new RedisRateLimitStore('scale-post-schedule'),
  passOnStoreError: true,
  keyGenerator: (req) => `posts:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, code: 'slow-down', message: 'That is a lot of posts in one hour. Try again a little later.' },
});

/**
 * Watch-page links that matched nothing, per connection: only refused links
 * count (skipSuccessfulRequests), so an office or campus behind one address
 * is limited per viewer link (beatLimiter, viewerPingLimiter, watchLimiter),
 * while a script trying links is still stopped quickly.
 */
export const watchMissLimiter = expressRateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  // A miss is a refused link (404 unknown, 410 removed, 400): not a server failure or another limiter's 429.
  requestWasSuccessful: (_req, res) => res.statusCode < 400 || res.statusCode === 429 || res.statusCode >= 500,
  store: new RedisRateLimitStore('scale-watch-miss'),
  passOnStoreError: true,
  keyGenerator: (req) => `watchmiss:${ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, message: 'Too many requests. Try again later.' },
});
