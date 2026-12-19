import expressRateLimit, { ipKeyGenerator, type Options } from 'express-rate-limit';
import type { Request, Response } from 'express';
import { RedisRateLimitStore } from './rateLimitStore';

/**
 * Limits on the join link for large meetings (live-large-meetings, security
 * review 2026-12-17), per connection, beside the link's own limits
 * (rateLimit.ts sessionEntryLimiter / sessionEntryIpLimiter):
 *
 * - guest identities made: a signed-out visitor who types a name gets a new
 *   account-free identity each time; 60 an hour per address (an office or a
 *   classroom behind one address still gets in; one link alone allows 30). Signed-in
 *   callers make none and are not counted.
 * - knocks: entries that end in a meeting's waiting room (answer 202); 20 per
 *   15 minutes per address, so one connection cannot fill a waiting room
 *   (the host also has Deny all). Only knocks count: every other answer is
 *   given back to the count once the request is done.
 *
 * Mount after optionalAuth, so the signed-in caller is known.
 */

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;

export const GUEST_CREATE_PER_HOUR = 60;
export const KNOCKS_PER_15_MIN = 20;

export const guestCreateRules: Partial<Options> = {
  windowMs: ONE_HOUR_MS,
  limit: GUEST_CREATE_PER_HOUR,
  /** Only a signed-out visitor who sent a name can be made a guest identity. */
  skip: (req: Request) => Boolean(req.user?.userId) || typeof req.body?.name !== 'string',
  /**
   * Counted by what happened, not by the answer: enterSession sets
   * res.locals.guestCreated when it made an identity, and only those requests
   * stay counted (a refusal after the identity was made, e.g. a full waiting
   * room, still counts; security review 2026-12-17).
   */
  skipSuccessfulRequests: true,
  requestWasSuccessful: (_req: Request, res: Response) => res.locals?.guestCreated !== true,
  keyGenerator: (req: Request) => `guest-create:${ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, message: 'Too many new guests from this connection. Try again in an hour, or sign in.' },
};

export const knockRules: Partial<Options> = {
  windowMs: FIFTEEN_MINUTES_MS,
  limit: KNOCKS_PER_15_MIN,
  skipSuccessfulRequests: true,
  /** "Successful" here means "not a knock", so only knocks stay counted. */
  requestWasSuccessful: (_req: Request, res: Response) => res.statusCode !== 202,
  keyGenerator: (req: Request) => `knock:${ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, message: 'Too many tries at this waiting room from this connection. Try again in a few minutes.' },
};

export const guestCreateIpLimiter = expressRateLimit({
  ...guestCreateRules, standardHeaders: 'draft-7', legacyHeaders: false,
  store: new RedisRateLimitStore('meeting-guest-create'), passOnStoreError: true,
});

export const knockIpLimiter = expressRateLimit({
  ...knockRules, standardHeaders: 'draft-7', legacyHeaders: false,
  store: new RedisRateLimitStore('meeting-knock'), passOnStoreError: true,
});
