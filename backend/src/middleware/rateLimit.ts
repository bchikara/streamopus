import expressRateLimit, { ipKeyGenerator, type Options } from 'express-rate-limit';
import type { Request } from 'express';
import { createHash } from 'crypto';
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
  standardHeaders: 'draft-7', legacyHeaders: false,
  message: { success: false, error: 'Too many sign-in attempts. Try again later.' },
});

export const emailIpLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 20,
  standardHeaders: 'draft-7', legacyHeaders: false,
  message: { success: false, error: 'Too many requests. Try again later.' },
});

export const signinLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 10,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: emailOrIpKey,
  message: { success: false, error: 'Too many sign-in attempts. Try again later.' },
});

/** Renewing a sign-in: a tab does it every ~13 minutes, so this only stops floods. */
export const refreshLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 60,
  standardHeaders: 'draft-7', legacyHeaders: false,
  message: { success: false, error: 'Too many requests. Try again later.' },
});
export const signupLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 10,
  standardHeaders: 'draft-7', legacyHeaders: false,
  message: { success: false, error: 'Too many signup attempts from this IP. Try again later.' },
});
export const passwordResetLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 5,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: emailOrIpKey,
  message: { success: false, error: 'Too many password reset attempts. Try again later.' },
});
export const emailVerificationLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 5,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: emailOrIpKey,
  message: { success: false, error: 'Too many verification emails requested. Try again later.' },
});

/** Public contact form: a person rarely needs more than a few messages an hour. */
export const contactLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 5,
  standardHeaders: 'draft-7', legacyHeaders: false,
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
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip ?? 'unknown')}:${String(req.params.token ?? '').slice(0, 64)}`,
  message: { success: false, error: 'Too many attempts to join this session from this connection. Try again later.' },
});
export const sessionEntryIpLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 300,
  standardHeaders: 'draft-7', legacyHeaders: false,
  message: { success: false, error: 'Too many attempts to join from this connection. Try again later.' },
});

/**
 * Work that runs a model or stores a file (AI voice, audio translation,
 * image uploads): per signed-in person, so place it after protect.
 */
export const heavyWorkLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 60,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown'),
  message: { success: false, message: 'That is a lot in one hour. Try again a little later.' },
});

/**
 * The Engager: replies sent, hides and drafts written, per signed-in person.
 * Well above a creator clearing their inbox; a ceiling for a script posting
 * through someone's channel.
 */
export const engageLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 300,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown'),
  message: { success: false, message: 'That is a lot of replies in one hour. Try again a little later.' },
});

/**
 * Scene media (logos, slideshow pictures, clips, PDF slides): one request per
 * file, so a 20-picture slideshow is 20 requests. Per signed-in person.
 */
export const sceneAssetLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 300,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown'),
  message: { success: false, message: 'That is a lot of uploads in one hour. Try again a little later.' },
});

/** Invite emails: generous for a host, a ceiling for anyone trying to use Cue to send mail. */
export const inviteLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 40,
  standardHeaders: 'draft-7', legacyHeaders: false,
  message: { success: false, message: 'Too many invites sent in the last hour. Try again later.' },
});

/**
 * The video editor: saves (it saves by itself while you work) and waveform
 * reads, per signed-in person. Far above what one editor does; a ceiling for a script.
 */
export const editorLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 1500,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown'),
  message: { success: false, message: 'Too many requests from the editor. Try again in a few minutes.' },
});

/** Support chat: new conversations per signed-in person (after protect). A stuck person rarely needs more than a few. */
export const supportThreadLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 10,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown'),
  message: { success: false, message: 'That is a lot of new conversations in an hour. Add to the one you have, or try again later.' },
});

/** Support chat: messages per signed-in person, generous for a real back-and-forth. */
export const supportMessageLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 60,
  standardHeaders: 'draft-7', legacyHeaders: false,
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
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip ?? 'unknown')}:${String(req.params.publicId ?? '').slice(0, 64)}`,
  message: { success: false, message: 'Too many sign-ups from this connection. Try again later.' },
});
export const registerEmailLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 5,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `${emailOrIpKey(req)}:${String(req.params.publicId ?? '').slice(0, 64)}`,
  message: { success: false, message: 'Too many sign-ups for this address. Check your inbox for the confirmation.' },
});

/** Watch links and unsubscribing: per connection and link (an office behind one address is many viewers); guessing is stopped by scaleLimits.ts watchMissLimiter. */
export const watchLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 300,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip ?? 'unknown')}:${String(req.params.token ?? req.params.publicId ?? '').slice(0, 64)}`,
  message: { success: false, message: 'Too many requests. Try again later.' },
});

/**
 * Watch heartbeats (one per 30 s while playing): per connection and link, so an office's viewers do not
 * share a limit. Below, a flood ceiling per connection (about 2,000 viewers); guessing: watchMissLimiter.
 */
export const beatLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 90,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip ?? 'unknown')}:${String(req.params.token ?? '').slice(0, 64)}`,
  message: { success: false, message: 'Too many requests. Try again later.' },
});
export const beatIpLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 120_000,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? 'unknown'),
  message: { success: false, message: 'Too many requests. Try again later.' },
});

/** Certificate verification by code: per connection. */
export const certificateLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS, limit: 120, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? 'unknown'),
  message: { success: false, message: 'Too many requests. Try again later.' },
});

/** The team's support reply routes (shared key): per connection, so a guessed key cannot be hammered. */
export const supportTeamLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 100,
  standardHeaders: 'draft-7', legacyHeaders: false,
  message: { success: false, message: 'Too many requests. Try again later.' },
});

/**
 * Overlay links (/api/overlay/:token): read with the secret alone, no account.
 * An OBS browser source loads once and then listens on the socket, so a few
 * reloads a minute is plenty; the ceiling is per address, also against guessing.
 */
export const overlayLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 120,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? 'unknown'),
  message: { success: false, message: 'Too many overlay requests. Try again in a few minutes.' },
});

const perLink = (req: Request) => `${ipKeyGenerator(req.ip ?? 'unknown')}:${String(req.params.token ?? '').slice(0, 64)}`;

/** Review links (/api/review/:token): reading the page, its comments and its video, per connection and link. */
export const reviewReadLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 300,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: perLink,
  message: { success: false, message: 'Too many requests for this review. Try again in a few minutes.' },
});

/** Review links: writing, changing or deleting comments, per connection and link. */
export const reviewWriteLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 120,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: perLink,
  message: { success: false, message: 'That is a lot of comments in an hour. Try again a little later.' },
});

/** Review links: approval decisions, per connection and link (a person changes their mind a few times, not dozens). */
export const linkDecisionLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 10,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: perLink,
  message: { success: false, message: 'Too many decisions on this review from here. Try again later.' },
});

/** Review links: a wide ceiling per connection across every link, so a script cannot walk through tokens. */
export const reviewIpLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 1200,
  standardHeaders: 'draft-7', legacyHeaders: false,
  message: { success: false, message: 'Too many requests from this connection. Try again later.' },
});

/** Comments and review links written by a signed-in owner (after protect). */
export const commentLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 300,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown'),
  message: { success: false, message: 'Too many comment changes. Try again in a few minutes.' },
});

/** Sharing a show with guests sends email: per signed-in person (after protect). */
export const guestInviteLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 60,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `guestinv:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, message: 'Too many shares in an hour. Try again later.' },
});

/** "Request access" notifies owners and admins: per signed-in person (after protect). */
export const accessRequestLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 10,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `accreq:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, message: 'Too many access requests in an hour. Try again later.' },
});

/** Workspace invites send email: per signed-in person (after protect). */
export const workspaceInviteLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 50,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `wsinv:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, message: 'Too many invites in an hour. Try again later.' },
});

/**
 * Live meeting transcript chunks: one every 6 s per person while they talk
 * (150 in 15 minutes), per signed-in person. A ceiling, not a working limit.
 */
export const meetingChunkLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 250,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown'),
  message: { success: false, message: 'Too many transcript chunks. Try again in a few minutes.' },
});

/** Search and ask across meetings, and opening a meeting share link: per signed-in person (after protect). */
export const meetingSearchLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 300,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown'),
  message: { success: false, message: 'Too many searches. Try again in a few minutes.' },
});

/** Sending a meeting follow-up: one send mails everyone ticked, so a handful per quarter hour is plenty. */
export const meetingFollowUpLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 10,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `mtgfu:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, code: 'slow-down', message: 'You sent a lot of follow-ups just now. Try again in a few minutes.' },
});

/**
 * Questions to the live meeting assistant (typed or spoken): each may run the
 * language model and a voice one the transcription service, per signed-in person.
 */
export const meetingAssistantLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 40,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `mtgask:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, code: 'slow-down', message: 'You asked the assistant a lot just now. Try again in a few minutes.' },
});

/** The phone page behind a "From your phone" link: a wide ceiling per connection, so a script cannot walk through tokens. */
export const phoneLinkIpLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 120,
  standardHeaders: 'draft-7', legacyHeaders: false,
  message: { success: false, message: 'Too many requests from this connection. Try again in a few minutes.' },
});

/** Imports from a link: each one downloads a whole file on the server. Per signed-in person (after protect). */
export const urlImportLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 20,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `urlimp:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, message: 'That is a lot of imports in one hour. Try again a little later.' },
});

/**
 * Public files with no sign-in (podcast feed, covers, enclosures, poster frames,
 * designer covers): podcast apps and players poll these, so the ceiling is wide,
 * per connection, against floods and download-count inflation (security review 2026-11-25).
 */
export const publicFileLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 600,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `pubfile:${ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, message: 'Too many requests from this connection. Try again in a few minutes.' },
});

/**
 * Stream-health readings from the egress renderer: one every 3 s per stream,
 * and every stream posts from the egress host's address, so the ceiling allows
 * about 20 streams per host. Bad tokens are still checked on each request.
 */
export const egressHealthLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 6000,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `egh:${ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, message: 'Too many readings. Try again in a few minutes.' },
});

/** Sign-up emails per mailbox: signing up again re-sends a link or an "already have an account" note, never a flood. */
export const signupMailboxLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 10,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: emailOrIpKey,
  message: { success: false, error: 'Too many sign-up attempts for this address. Try again later.' },
});

/** Email change requests and account deletion attempts per person (each checks a password). */
export const accountSecurityLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 10,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `acct:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, error: 'Too many attempts. Try again later.' },
});

/** Password tries in Settings > Developer sudo mode (middleware/requireSudo.ts): only requests that carry a password count. */
export const sudoPasswordLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 10,
  standardHeaders: 'draft-7', legacyHeaders: false,
  skip: (req) => typeof (req.body as { password?: unknown } | undefined)?.password !== 'string',
  keyGenerator: (req) => `sudo:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, message: 'Too many password tries. Try again in an hour.' },
});

/** Unsubscribe pages and one-click posts per connection (each link is a signed token; this only stops floods). */
export const emailLinkLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 60,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `emaillink:${ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, message: 'Too many requests. Try again in a few minutes.' },
});

/** Watch page "still here" pings (live viewer count): one every 30 s per open page, room for a few reloads. */
export const viewerPingLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 60,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip ?? 'unknown')}:${String(req.params.token ?? '').slice(0, 64)}`,
  message: { success: false, message: 'Too many requests. Try again later.' },
});

/** Product-analytics events from the browser, per signed-in person: a few a day is normal; this is a ceiling for a script. */
export const analyticsLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 120,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `analytics:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, message: 'Too many requests.' },
});

/**
 * Meeting agent actions and tool connects: each run calls a connected tool
 * (Linear, Slack) as the person, so a busy meeting's worth per quarter hour.
 */
export const agentActionLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  limit: 60,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `agent:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, code: 'slow-down', message: 'That is a lot of actions at once. Try again in a few minutes.' },
});

/**
 * Alert webhooks (Ko-fi): per webhook address. A real page gets a few
 * payments a minute at most; this only stops a flood at one address.
 */
export const alertHookLimiter = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `hook:${String(req.params.hookId ?? '')}`,
  message: { success: false, message: 'Too many deliveries.' },
});

/** Settings > Developer changes (make or revoke keys, add endpoints, test sends): per signed-in person. Added after the older limiters so they keep their Redis names (`l${n}` by order); new limiters go below. */
export const developerLimiter = rateLimit({
  windowMs: ONE_HOUR_MS,
  limit: 120,
  standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown'),
  message: { success: false, message: 'That is a lot of changes in one hour. Try again a little later.' },
});

/**
 * AI avatars (routes/aiAvatarRoutes.ts), per signed-in person: making an
 * avatar trains a model at the provider (about $1 each), so a few an hour is
 * plenty; videos are also capped by plan minutes, this only stops a flood.
 */
export const avatarCreateLimiter = rateLimit({
  windowMs: ONE_HOUR_MS, limit: 5, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `avatar:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, code: 'slow-down', message: 'That is a lot of new avatars in an hour. Try again later.' },
});
export const avatarVideoLimiter = rateLimit({
  windowMs: ONE_HOUR_MS, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `avvideo:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, code: 'slow-down', message: 'That is a lot of avatar videos in an hour. Try again later.' },
});

/** Show pack imports (routes/packRoutes.ts), per person: each unpacks up to 50 MB, probes and stores files; a few an hour is plenty. */
export const packImportLimiter = rateLimit({
  windowMs: ONE_HOUR_MS, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `pack:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, code: 'slow-down', message: 'That is a lot of pack imports in an hour. Try again later.' },
});

/** Show pack exports (routes/packRoutes.ts GET /:packId/export), per person: each reads up to 50 MB and builds the archive in memory. */
export const packExportLimiter = rateLimit({
  windowMs: ONE_HOUR_MS, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `packexp:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, code: 'slow-down', message: 'That is a lot of pack exports in an hour. Try again later.' },
});

/** "Save as pack" (routes/packRoutes.ts), per person: each save types and stores every file of five scenes; 30 an hour. */
export const packBuildLimiter = rateLimit({
  windowMs: ONE_HOUR_MS, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `packbuild:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, code: 'slow-down', message: 'That is a lot of pack saves in an hour. Try again later.' },
});

/** "Download all my content" (routes/contentExportRoutes.ts POST), per person, 3 a day: each copies every stored file. Appended last (limiters are named l1, l2... by order). */
export const contentExportLimiter = rateLimit({
  windowMs: 24 * ONE_HOUR_MS, limit: 3, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `contentexp:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, code: 'slow-down', message: 'You can ask for a full download 3 times a day. Use the one you have, or try again tomorrow.' },
});

/** Report links on public pages (routes/trustRoutes.ts), per connection: 10 an hour. Appended last; never reorder. */
export const reportLimiter = rateLimit({
  windowMs: ONE_HOUR_MS, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `report:${ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, code: 'slow-down', message: 'You have sent a lot of reports in an hour. Try again later.' },
});

/** DMCA notices and counter-notices (routes/trustRoutes.ts), per connection: 5 a day. Appended after reportLimiter. */
export const dmcaLimiter = rateLimit({
  windowMs: 24 * ONE_HOUR_MS, limit: 5, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `dmca:${ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, code: 'slow-down', message: 'You have sent several notices today. Try again tomorrow, or email the address on the copyright page.' },
});

/** Cancel and reactivate in Settings (routes/billingRoutes.ts), per person, 10 an hour: each calls Stripe and may send an email. Appended after dmcaLimiter. */
export const billingChangeLimiter = rateLimit({
  windowMs: ONE_HOUR_MS, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `billchange:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, code: 'slow-down', message: 'That is a lot of plan changes in an hour. Try again later.' },
});

export const growthPublicLimiter = rateLimit({ windowMs: ONE_HOUR_MS, limit: 120, standardHeaders: 'draft-7', legacyHeaders: false, keyGenerator: (req) => `growth:${ipKeyGenerator(req.ip ?? 'unknown')}`, message: { success: false, code: 'slow-down', message: 'That is a lot of requests in an hour. Try again later.' } }); // Public growth routes per address (referral visits, embed viewers; routes/growthRoutes.ts). Appended last.

/**
 * Two-step codes at sign-in (routes/authRoutes.ts POST /two-step/verify):
 * per waiting sign-in (its cookie), 5 in 15 minutes, matching the 5 tries a
 * waiting sign-in allows; per connection 30. A per-account lockout in the
 * database (utils/twoStepRules.ts MAX_FAILURES) stops guesses spread over
 * many connections. Appended after growthPublicLimiter; never reorder.
 */
const challengeKey = (req: Request): string => {
  const c: unknown = req.cookies?.cue_2fa;
  return typeof c === 'string' && c ? `2fa:${createHash('sha256').update(c).digest('hex').slice(0, 32)}` : `2fa-ip:${ipKeyGenerator(req.ip ?? 'unknown')}`;
};
export const twoStepCodeLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS, limit: 5, standardHeaders: 'draft-7', legacyHeaders: false, keyGenerator: challengeKey,
  message: { success: false, code: 'slow-down', message: 'Too many codes tried. Wait 15 minutes, then sign in again.' },
});
export const twoStepIpLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `2faip:${ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, code: 'slow-down', message: 'Too many codes tried from this connection. Try again later.' },
});

/** Two-step changes in Settings (turn on, off, new recovery codes), per person: each checks a code; 10 in 15 minutes. Appended after twoStepIpLimiter. */
export const twoStepSettingsLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `2faset:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, code: 'slow-down', message: 'Too many tries. Wait 15 minutes, then try again.' },
});

/** "Ask after Google or GitHub sign-in" changes (PATCH /api/auth/two-step), per person: turning it off checks a code; 10 in 15 minutes. Appended after twoStepSettingsLimiter; never reorder. */
export const twoStepPrefLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `2fapref:${req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  message: { success: false, code: 'slow-down', message: 'Too many changes. Wait 15 minutes, then try again.' },
});

/** Review link password tries (POST /api/review/:token/unlock), per connection and link: each runs bcrypt; 10 in 15 minutes. Appended after twoStepPrefLimiter; never reorder. */
export const reviewUnlockLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `rvpass:${perLink(req)}`,
  message: { success: false, code: 'slow-down', message: 'Too many tries. Wait 15 minutes, then try again.' },
});

/** Review link downloads (GET /api/review/:token/download), per connection and link: 30 an hour. Appended after reviewUnlockLimiter; never reorder. */
export const reviewDownloadLimiter = rateLimit({
  windowMs: ONE_HOUR_MS, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `rvdl:${perLink(req)}`,
  message: { success: false, message: 'Too many downloads from here. Try again later.' },
});
