import expressRateLimit, { ipKeyGenerator } from 'express-rate-limit';
import type { Request } from 'express';
import { RedisRateLimitStore } from './rateLimitStore';

/**
 * Limits for post copy checks, comment sentiment and audience/competitors
 * (ana-seo-sentiment, social-demographics-competitors). Kept here because
 * middleware/rateLimit.ts is at its 600-line limit; same Redis store with
 * its own prefixes, fails open like every limiter.
 */

const HOUR = 60 * 60 * 1000;
const who = (req: Request): string => req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown');

function limiter(prefix: string, windowMs: number, limit: number, message: string) {
  return expressRateLimit({
    windowMs, limit, standardHeaders: 'draft-7', legacyHeaders: false, store: new RedisRateLimitStore(prefix), passOnStoreError: true,
    keyGenerator: (req) => `${prefix}:${who(req)}`,
    message: { success: false, code: 'slow-down', message },
  });
}

/** The composer's live checklist: asked as the person types (debounced), so generous. */
export const seoScoreLimiter = limiter('seo-score', 15 * 60 * 1000, 900, 'Too many checks at once. Try again in a few minutes.');

/** "Fix it": each may call the model. */
export const seoFixLimiter = limiter('seo-fix', HOUR, 60, 'That is a lot of fixes in an hour. Try again later.');

/** "Read with AI" on comment sentiment: each reads up to 50 comments with the model. */
export const sentimentAiLimiter = limiter('sent-ai', HOUR, 20, 'That is a lot of AI reads in an hour. Try again later.');

/**
 * Adding competitors: each add asks YouTube once (1 unit of the shared
 * daily quota), so the number of tries an hour is held low; a workspace
 * keeps 10 at most whatever the limiter says.
 */
export const competitorAddLimiter = limiter('comp-add', HOUR, 30, 'That is a lot of channels in an hour. Try again later.');
