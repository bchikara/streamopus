import expressRateLimit, { ipKeyGenerator, type Options } from 'express-rate-limit';
import type { Request } from 'express';
import { RedisRateLimitStore } from './rateLimitStore';

/** Every limiter counts in Redis (shared across instances, kept across restarts) and fails open. */
let named = 0;
function rateLimit(options: Partial<Options>) {
  return expressRateLimit({ ...options, store: new RedisRateLimitStore(`l${++named}`), passOnStoreError: true });
}

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;

/**
 * One bucket per mailbox, however the address is written: limiters run
 * before validation, so " Victim+1@Gmail.com" must count as victim@gmail.com.
 */
export function mailboxKey(raw: string): string {
  const [local = '', domain = ''] = raw.trim().toLowerCase().split('@');
  const base = local.split('+')[0];
  const gmail = domain === 'gmail.com' || domain === 'googlemail.com';
  return `${gmail ? base.replace(/\./g, '') : base}@${gmail ? 'gmail.com' : domain}`;
}

function emailOrIpKey(req: Request): string {
  return typeof req.body?.email === 'string' ? mailboxKey(req.body.email) : ipKeyGenerator(req.ip ?? 'unknown');
}

/** A ceiling per address on top of the per-mailbox limits, so one machine cannot walk through many accounts. */
export const signinIpLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 50,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, error: 'Too many sign-in attempts. Try again later.' },
});

export const emailIpLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, error: 'Too many requests. Try again later.' },
});

export const signinLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: emailOrIpKey,
  message: { success: false, error: 'Too many sign-in attempts. Try again later.' },
});

/** Renewing a sign-in: a tab does it every ~13 minutes, so this only stops floods. */
export const refreshLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, error: 'Too many requests. Try again later.' },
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

/**
 * Entering a session by link. Counted per connection and link, so a studio
 * full of guests on one network, or a test run, does not lock out other
 * sessions; a wider per-connection ceiling still stops scripts making
 * identities across many links.
 */
export const sessionEntryLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip ?? 'unknown')}:${String(req.params.token ?? '').slice(0, 64)}`,
  message: { success: false, error: 'Too many attempts to join this session from this connection. Try again later.' },
});

export const sessionEntryIpLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, error: 'Too many attempts to join from this connection. Try again later.' },
});

/**
 * Work that runs a model or stores a file (AI voice, audio translation,
 * image uploads): per signed-in person, so place it after protect.
 */
export const heavyWorkLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown'),
  message: { success: false, message: 'That is a lot in one hour. Try again a little later.' },
});

/**
 * Scene media (logos, slideshow pictures, clips, PDF slides): one request per
 * file, so a 20-picture slideshow is 20 requests. Per signed-in person.
 */
export const sceneAssetLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown'),
  message: { success: false, message: 'That is a lot of uploads in one hour. Try again a little later.' },
});

/** Invite emails: generous for a host, a ceiling for anyone trying to use Cue to send mail. */
export const inviteLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 40,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, message: 'Too many invites sent in the last hour. Try again later.' },
});

/**
 * The video editor: saves (it saves by itself while you work) and waveform
 * reads, per signed-in person. Far above what one editor does; a ceiling for a script.
 */
export const editorLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 1500,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown'),
  message: { success: false, message: 'Too many requests from the editor. Try again in a few minutes.' },
});

/** Support chat: new conversations per signed-in person (after protect). A stuck person rarely needs more than a few. */
export const supportThreadLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown'),
  message: { success: false, message: 'That is a lot of new conversations in an hour. Add to the one you have, or try again later.' },
});

/** Support chat: messages per signed-in person, generous for a real back-and-forth. */
export const supportMessageLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown'),
  message: { success: false, message: 'Too many messages in the last hour. Try again a little later.' },
});

/**
 * Webinar registration (public, signed out): per connection and page, a
 * per-mailbox bucket so one address cannot be signed up (and mailed) over and
 * over, and a looser per-connection ceiling across pages.
 */
export const registerLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip ?? 'unknown')}:${String(req.params.publicId ?? '').slice(0, 64)}`,
  message: { success: false, message: 'Too many sign-ups from this connection. Try again later.' },
});

export const registerEmailLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `${emailOrIpKey(req)}:${String(req.params.publicId ?? '').slice(0, 64)}`,
  message: { success: false, message: 'Too many sign-ups for this address. Check your inbox for the confirmation.' },
});

/** Opening watch links and unsubscribing (token lookups): per connection, so tokens cannot be guessed at speed. */
export const watchLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, message: 'Too many requests. Try again later.' },
});

/** The team's support reply routes (shared key): per connection, so a guessed key cannot be hammered. */
export const supportTeamLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 100,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, message: 'Too many requests. Try again later.' },
});
