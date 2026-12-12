import expressRateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { RedisRateLimitStore } from './rateLimitStore';

/**
 * Limits for guest booking (routes/guestBookingRoutes.ts). Kept here because
 * middleware/rateLimit.ts is at its 600-line limit; same Redis store, fails
 * open like every limiter. Public pages are per connection; a booking is
 * per connection and per page (so one page cannot be flooded from many
 * addresses without also hitting its own cap); the host's own settings per
 * account.
 */

const HOUR = 60 * 60 * 1000;
const QUARTER = 15 * 60 * 1000;

type Req = { user?: { userId?: string }; ip?: string; params?: Record<string, string> };
const ip = (req: Req): string => ipKeyGenerator(req.ip ?? 'unknown');
const who = (req: Req): string => req.user?.userId ?? ip(req);
const page = (req: Req): string => String(req.params?.slug ?? '').slice(0, 60).toLowerCase();

const make = (name: string, windowMs: number, limit: number, key: (req: Req) => string, message: string) => expressRateLimit({
  windowMs, limit, standardHeaders: 'draft-7', legacyHeaders: false, store: new RedisRateLimitStore(name), passOnStoreError: true,
  keyGenerator: (req) => `${name}:${key(req as Req)}`, message: { success: false, code: 'slow-down', message },
});

/** The public page and its open times. */
export const bookingReadLimiter = make('book-read', QUARTER, 300, ip, 'Too many requests. Try again in a few minutes.');

/** Making a booking, per connection. */
export const bookingCreateLimiter = make('book-make', HOUR, 10, ip, 'Too many bookings from here. Try again later.');

/** Making a booking, per page from everyone: a page takes at most this many an hour. */
export const bookingPageCapLimiter = make('book-page', HOUR, 60, page, 'This page is taking a lot of bookings right now. Try again later.');

/** The guest's own booking link: reads, moves, cancel, signing. */
export const bookingManageLimiter = make('book-manage', QUARTER, 120, ip, 'Too many requests. Try again in a few minutes.');

/** Headshot uploads. */
export const bookingUploadLimiter = make('book-photo', HOUR, 20, ip, 'Too many uploads. Try again later.');

/** The host's pages, releases and guest list. */
export const bookingHostLimiter = make('book-host', QUARTER, 300, who, 'That is a lot of changes at once. Try again in a few minutes.');
