import { createHash, createHmac, timingSafeEqual } from 'crypto';
import { env } from '../../config/env';
import { mailboxKey } from '../../middleware/rateLimit';
import { releaseWindows, reserveWindows } from '../../middleware/rateLimitStore';
import { ReviewEmailSuppression } from '../../models/ReviewEmailSuppression';
import { ReviewerEmail } from '../../models/ReviewerEmail';
import { ipGroup } from './reviewAdmission';

/**
 * Who may be sent a review reply confirmation (security review 2026-12-21,
 * email bombing): limits per RECIPIENT across every link and reviewer key
 * (1 per 10 minutes, 3 per day), per connection (10 an hour, /24 or /48,
 * not the reviewer key), none while a confirmation to that address on the
 * same link is still open (per link, so one stranger's pending request
 * cannot lock a real reviewer out elsewhere), none ever to an address that
 * pressed "Stop these emails". Two keys (owner decision 2026-12-21): the
 * RATE counters use the conservative fold (`mailboxKey`: +tag dropped at
 * every domain, Gmail dots, googlemail = gmail), so spellings cannot
 * multiply the limit; Stop, suppressions and rows use `canonicalAddress`,
 * folding only where the provider documents aliasing, so one Stop never
 * silences someone else's mailbox. Counts are atomic in Redis and fail
 * closed.
 */

/** Providers that document plus addressing (the +tag reaches the same mailbox); dots still count there. */
const PLUS_ONLY = new Set(['outlook.com', 'hotmail.com', 'icloud.com', 'fastmail.com']);

/**
 * Lower case and trimmed; Gmail (gmail.com, googlemail.com -> gmail.com)
 * also drops dots and the +tag, as Google documents; Outlook, Hotmail,
 * iCloud and Fastmail drop the +tag only; every other provider is kept as
 * typed (a dot or +tag may be a different person's mailbox there).
 */
export function canonicalAddress(raw: string): string {
  const e = raw.trim().toLowerCase();
  const at = e.lastIndexOf('@');
  if (at < 1) return e;
  let local = e.slice(0, at);
  let domain = e.slice(at + 1);
  if (domain === 'googlemail.com') domain = 'gmail.com';
  if (domain === 'gmail.com') local = local.split('+')[0].replace(/\./g, '');
  else if (PLUS_ONLY.has(domain)) local = local.split('+')[0];
  return `${local}@${domain}`;
}

const MIN = 60_000;
export const CONFIRM_LIMITS = { perIpHour: 10, perAddress10m: 1, perAddressDay: 3 } as const;

/** sha256 of the canonical address: rows, Stop links and suppressions. */
export const toHashOf = (email: string): string => createHash('sha256').update(`review-email-to:${canonicalAddress(email)}`).digest('hex');
/** sha256 of the conservative fold (+tag at every domain, Gmail dots): the rate counters only. */
const rateKeyOf = (email: string): string => createHash('sha256').update(`review-email-rate:${mailboxKey(email)}`).digest('hex');
const ipKey = (ip: string): string => createHmac('sha256', env.JWT_SECRET).update(`review-email-ip:${ipGroup(ip)}`).digest('hex').slice(0, 32);
const stopSig = (toHash: string): string => createHmac('sha256', env.JWT_SECRET).update(`review-email-stop:${toHash}`).digest('base64url').slice(0, 32);

/**
 * send = go ahead (the units are taken); quiet = answer as if sent and send
 * nothing, so the answer never tells whether an address is suppressed,
 * pending or capped; ip = this connection asked too often; down = Redis is
 * not reachable (refuse).
 */
export type ConfirmVerdict = 'send' | 'quiet' | 'ip' | 'down';

export async function mayConfirmTo(email: string, shareId: unknown, ip: string, now = Date.now()): Promise<ConfirmVerdict> {
  const toHash = toHashOf(email);
  const rate = rateKeyOf(email);
  if (await ReviewEmailSuppression.exists({ toHash })) return 'quiet';
  if (await ReviewerEmail.exists({ toHash, shareId, confirmedAt: { $exists: false }, confirmExpiresAt: { $gt: new Date(now) } })) return 'quiet';
  const tenMin = `rl:review-email:to10m:${rate}`;
  try {
    if (await reserveWindows([`rl:review-email:ip:${ipKey(ip)}`], [CONFIRM_LIMITS.perIpHour], 60 * MIN) !== 0) return 'ip';
    if (await reserveWindows([tenMin], [CONFIRM_LIMITS.perAddress10m], 10 * MIN) !== 0) return 'quiet';
    if (await reserveWindows([`rl:review-email:day:${rate}`], [CONFIRM_LIMITS.perAddressDay], 24 * 60 * MIN) !== 0) {
      await releaseWindows([tenMin]);
      return 'quiet';
    }
  } catch {
    return 'down';
  }
  return 'send';
}

/** The "Stop these emails" token in a confirmation: the address hash and its signature; never ends. */
export const stopTokenFor = (email: string): string => { const h = toHashOf(email); return `${h}.${stopSig(h)}`; };

/** Suppresses the address and deletes every reviewer row for it. False for a token that is not ours. */
export async function stopByToken(raw: unknown): Promise<boolean> {
  if (typeof raw !== 'string' || raw.length > 120) return false;
  const [toHash, sig] = raw.split('.');
  if (!toHash || !/^[0-9a-f]{64}$/.test(toHash) || !sig) return false;
  const want = Buffer.from(stopSig(toHash));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return false;
  await ReviewEmailSuppression.updateOne({ toHash }, { $setOnInsert: { toHash } }, { upsert: true });
  await ReviewerEmail.deleteMany({ toHash });
  return true;
}

export async function isSuppressed(toHash: string | undefined): Promise<boolean> {
  return Boolean(toHash && await ReviewEmailSuppression.exists({ toHash }));
}
