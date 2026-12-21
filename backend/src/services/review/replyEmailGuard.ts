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
 * (1 per 10 minutes, 3 per day, on the normalised mailbox), per connection
 * (10 an hour, /24 or /48, not the reviewer key), none while a confirmation
 * to that address is still open, none ever to an address that pressed
 * "Stop these emails". Counts are atomic in Redis and fail closed.
 */

const MIN = 60_000;
export const CONFIRM_LIMITS = { perIpHour: 10, perAddress10m: 1, perAddressDay: 3 } as const;

/** sha256 of the normalised mailbox (gmail dots and +tags folded), the only form the throttles and suppressions keep. */
export const toHashOf = (email: string): string => createHash('sha256').update(`review-email-to:${mailboxKey(email)}`).digest('hex');
const ipKey = (ip: string): string => createHmac('sha256', env.JWT_SECRET).update(`review-email-ip:${ipGroup(ip)}`).digest('hex').slice(0, 32);
const stopSig = (toHash: string): string => createHmac('sha256', env.JWT_SECRET).update(`review-email-stop:${toHash}`).digest('base64url').slice(0, 32);

/**
 * send = go ahead (the units are taken); quiet = answer as if sent and send
 * nothing, so the answer never tells whether an address is suppressed,
 * pending or capped; ip = this connection asked too often; down = Redis is
 * not reachable (refuse).
 */
export type ConfirmVerdict = 'send' | 'quiet' | 'ip' | 'down';

export async function mayConfirmTo(email: string, ip: string, now = Date.now()): Promise<ConfirmVerdict> {
  const toHash = toHashOf(email);
  if (await ReviewEmailSuppression.exists({ toHash })) return 'quiet';
  if (await ReviewerEmail.exists({ toHash, confirmedAt: { $exists: false }, confirmExpiresAt: { $gt: new Date(now) } })) return 'quiet';
  const tenMin = `rl:review-email:to10m:${toHash}`;
  try {
    if (await reserveWindows([`rl:review-email:ip:${ipKey(ip)}`], [CONFIRM_LIMITS.perIpHour], 60 * MIN) !== 0) return 'ip';
    if (await reserveWindows([tenMin], [CONFIRM_LIMITS.perAddress10m], 10 * MIN) !== 0) return 'quiet';
    if (await reserveWindows([`rl:review-email:day:${toHash}`], [CONFIRM_LIMITS.perAddressDay], 24 * 60 * MIN) !== 0) {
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
