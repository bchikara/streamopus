import rateLimit, { ipKeyGenerator } from 'express-rate-limit';

/**
 * Limits for the routes Ask Cue's phase 2 jobs added (agent-job-comment-triage).
 * A group send is up to 20 replies (services/engage/sendMany.ts MAX_GROUP),
 * so 15 groups an hour matches the one-reply route's 300 (engageLimiter).
 */
export const engageGroupLimiter = rateLimit({
  windowMs: 60 * 60_000,
  limit: 15,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown'),
  message: { success: false, message: 'That is a lot of replies in one hour. Try again a little later.' },
});
