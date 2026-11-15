import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import type { Request } from 'express';

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;

function emailOrIpKey(req: Request): string {
  const email = typeof req.body?.email === 'string' ? req.body.email.toLowerCase() : null;
  return email ?? ipKeyGenerator(req.ip ?? 'unknown');
}

export const signinLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: emailOrIpKey,
  message: { success: false, error: 'Too many sign-in attempts. Try again later.' },
});

export const signupLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, error: 'Too many signup attempts from this IP. Try again later.' },
});

export const passwordResetLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: emailOrIpKey,
  message: { success: false, error: 'Too many password reset attempts. Try again later.' },
});

export const emailVerificationLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: emailOrIpKey,
  message: { success: false, error: 'Too many verification emails requested. Try again later.' },
});

/** Public contact form: a person rarely needs more than a few messages an hour. */
export const contactLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, error: 'Too many messages from this connection. Try again in an hour.' },
});

/** Entering a session by link. Generous for real guests, a ceiling for scripts making identities. */
export const sessionEntryLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, error: 'Too many attempts to join from this connection. Try again later.' },
});

/** Invite emails: generous for a host, a ceiling for anyone trying to use Cue to send mail. */
export const inviteLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 40,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, message: 'Too many invites sent in the last hour. Try again later.' },
});
