import expressRateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { RedisRateLimitStore } from './rateLimitStore';

/**
 * Limits for public reads that had none (security sweep 2026-12-17
 * follow-up): the embeddable player and its frame, setup asset files, avatar
 * files and the join-by-link page. Generous: these are pages many people open,
 * often behind one office address, and a page loads several assets at once.
 * They stop floods and token guessing, not viewers. Kept here because
 * middleware/rateLimit.ts is at its 600-line limit; named stores, so adding
 * one never shifts another's Redis keys. Same store, fails open.
 */

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;

type Req = { ip?: string; params?: Record<string, string | undefined> };
const ip = (req: Req): string => ipKeyGenerator(req.ip ?? 'unknown');

function limiter(name: string, limit: number, key: (req: Req) => string) {
  return expressRateLimit({
    windowMs: FIFTEEN_MINUTES_MS, limit, standardHeaders: 'draft-7', legacyHeaders: false,
    store: new RedisRateLimitStore(name), passOnStoreError: true,
    keyGenerator: (req) => `${name}:${key(req)}`,
    message: { success: false, code: 'slow-down', message: 'Too many requests. Try again in a few minutes.' },
  });
}

/** GET /api/embed/:embedId and its frame: per address. */
export const embedReadLimiter = limiter('embed-read', 600, ip);

/** GET /api/setups/assets/:file (scene images and slides, loaded by studios, overlays and watch pages): per address. */
export const setupAssetReadLimiter = limiter('setup-asset-read', 3000, ip);

/** GET /api/user/avatar/:file: per address. */
export const avatarReadLimiter = limiter('avatar-read', 3000, ip);

/** GET /api/sessions/join/:token (the join page reads it once, maybe a few reloads): per address. */
export const joinLinkReadLimiter = limiter('join-read', 300, ip);
