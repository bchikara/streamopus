import expressRateLimit, { ipKeyGenerator, type Options } from 'express-rate-limit';
import type { Request } from 'express';
import { RedisRateLimitStore } from './rateLimitStore';

/**
 * Limits on Ask to join (services/askToJoin.ts), mounted after `protect`:
 *
 * - per person: 10 asks in 15 minutes across all sessions, so one account
 *   cannot knock on studio after studio;
 * - per session address: 60 asks in 15 minutes from everyone, so a crowd
 *   (or many accounts) cannot bury the host's prompt; the waiting list's own
 *   cap and Deny all still apply;
 * - reading one's own status (the waiting page asks every few seconds):
 *   400 in 15 minutes per person.
 *
 * On top of these, services/askToJoin.ts caps distinct studio addresses per
 * account a day (ASK_REFS_PER_DAY). Rules exported so the check can read them
 * (services/__checks__/ask-to-join-db.check.ts).
 */

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;
export const ASKS_PER_USER = 10;
export const ASKS_PER_SESSION = 60;
export const ASK_READS_PER_USER = 400;

const who = (req: Request): string => req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown');

export const askUserRules: Partial<Options> = {
  windowMs: FIFTEEN_MINUTES_MS,
  limit: ASKS_PER_USER,
  keyGenerator: (req: Request) => `ask:u:${who(req)}`,
  message: { success: false, status: 'slow-down', message: 'You have asked a lot. Wait a few minutes, then try again.' },
};

export const askSessionRules: Partial<Options> = {
  windowMs: FIFTEEN_MINUTES_MS,
  limit: ASKS_PER_SESSION,
  keyGenerator: (req: Request) => `ask:s:${String(req.params.id ?? '').toLowerCase()}`,
  message: { success: false, status: 'slow-down', message: 'Lots of people are asking to join right now. Try again in a few minutes.' },
};

const common = { standardHeaders: 'draft-7' as const, legacyHeaders: false, passOnStoreError: true };

export const askUserLimiter = expressRateLimit({ ...askUserRules, ...common, store: new RedisRateLimitStore('ask-user') });
export const askSessionLimiter = expressRateLimit({ ...askSessionRules, ...common, store: new RedisRateLimitStore('ask-session') });
export const askReadLimiter = expressRateLimit({
  windowMs: FIFTEEN_MINUTES_MS, limit: ASK_READS_PER_USER, ...common, store: new RedisRateLimitStore('ask-read'),
  keyGenerator: (req: Request) => `ask:r:${who(req)}`,
  message: { success: false, message: 'Too many checks. Try again in a few minutes.' },
});
