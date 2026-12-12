import expressRateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { RedisRateLimitStore } from './rateLimitStore';

/**
 * Limits for tips and memberships (routes/moneyRoutes.ts). Kept here because
 * middleware/rateLimit.ts is at its 600-line limit; same Redis store, fails
 * open like every limiter. Public starts are per connection (each one opens
 * a Stripe Checkout); member links per connection; the creator's own
 * changes per account.
 */

const HOUR = 60 * 60 * 1000;
const QUARTER = 15 * 60 * 1000;

const ip = (req: { ip?: string }): string => ipKeyGenerator(req.ip ?? 'unknown');
const who = (req: { user?: { userId?: string }; ip?: string }): string => req.user?.userId ?? ip(req);

const make = (name: string, windowMs: number, limit: number, key: (req: { user?: { userId?: string }; ip?: string }) => string, message: string) => expressRateLimit({
  windowMs, limit, standardHeaders: 'draft-7', legacyHeaders: false, store: new RedisRateLimitStore(name), passOnStoreError: true,
  keyGenerator: (req) => `${name}:${key(req)}`, message: { success: false, code: 'slow-down', message },
});

/** A viewer starting a tip checkout. */
export const tipStartLimiter = make('money-tip', HOUR, 30, ip, 'That is a lot of tips at once. Try again in a little while.');

/** A fan starting a membership checkout. */
export const memberJoinLimiter = make('money-join', HOUR, 15, ip, 'Too many tries. Try again in a little while.');

/** "Email me my member link". */
export const memberLinkLimiter = make('money-link', HOUR, 10, ip, 'Too many tries. Try again in a little while.');

/** The member page: reads and one-click actions by key. */
export const memberPageLimiter = make('money-member', QUARTER, 120, ip, 'Too many requests. Try again in a few minutes.');

/** Public creator page reads. */
export const moneyPublicLimiter = make('money-public', QUARTER, 300, ip, 'Too many requests. Try again in a few minutes.');

/** A buyer starting a product checkout. */
export const purchaseStartLimiter = make('money-buy', HOUR, 20, ip, 'Too many tries. Try again in a little while.');

/** "Email me my links" on a product page. */
export const purchaseLinkLimiter = make('money-buy-link', HOUR, 10, ip, 'Too many tries. Try again in a little while.');

/** The buyer's page: reads, download and watch links by key (downloads are also capped per purchase). */
export const purchasePageLimiter = make('money-purchase', QUARTER, 120, ip, 'Too many requests. Try again in a few minutes.');

/** A creator uploading files to sell. */
export const productUploadLimiter = make('money-upload', HOUR, 30, who, 'That is a lot of uploads at once. Try again in a little while.');

/** The creator's own settings, tiers and refunds. */
export const moneyWriteLimiter = make('money-write', QUARTER, 200, who, 'That is a lot of changes at once. Try again in a few minutes.');
