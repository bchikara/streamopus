import { createHmac, randomBytes, timingSafeEqual } from 'crypto';

/**
 * Growth loops (gap-growth-loops), pure: referral codes, the first-touch
 * attribution cookie, self-referral rules, the "Made with Cue" badge decision
 * and the referrals page's counts. Checked by
 * utils/__checks__/growth-rules.check.ts.
 */

export const CODE_SHAPE = /^[a-z0-9]{8}$/;
const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/** Eight characters a person can read aloud: no 0/o, 1/l/i. */
export function newCode(bytes: Buffer = randomBytes(8)): string {
  return Array.from(bytes.subarray(0, 8), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

export const isCode = (v: unknown): v is string => typeof v === 'string' && CODE_SHAPE.test(v);

export type RefVia = 'link' | 'badge' | 'guest-end';
export const REF_VIAS: readonly RefVia[] = ['link', 'badge', 'guest-end'];
export const isVia = (v: unknown): v is RefVia => typeof v === 'string' && (REF_VIAS as readonly string[]).includes(v);

const sig = (secret: string, body: string): string => createHmac('sha256', secret).update(`cue-ref-v1:${body}`).digest('base64url').slice(0, 22);

/** The attribution cookie: code, how they came, when it was first set, signed so a visitor cannot write their own. */
export function signRef(secret: string, code: string, via: RefVia, atMs: number): string {
  const body = `${code}.${via}.${atMs.toString(36)}`;
  return `${body}.${sig(secret, body)}`;
}

export interface RefCookie { code: string; via: RefVia; atMs: number }

/** The cookie's contents when the signature holds and it is under `maxAgeMs` old; null otherwise. */
export function readRef(secret: string, raw: unknown, nowMs: number, maxAgeMs: number): RefCookie | null {
  if (typeof raw !== 'string' || raw.length > 80) return null;
  const parts = raw.split('.');
  if (parts.length !== 4) return null;
  const [code, via, at, mac] = parts;
  if (!isCode(code) || !isVia(via)) return null;
  const want = Buffer.from(sig(secret, `${code}.${via}.${at}`));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  const atMs = parseInt(at, 36);
  if (!Number.isFinite(atMs) || atMs > nowMs + 60_000 || nowMs - atMs > maxAgeMs) return null;
  return { code, via, atMs };
}

/** First touch: a visit sets the cookie only when there is no valid one yet, and never for the code's own owner. */
export function visitDecision(o: { existing: RefCookie | null; codeOwnerId: string | null; visitorId: string | null }): 'set' | 'keep' | 'unknown-code' | 'self' {
  if (!o.codeOwnerId) return 'unknown-code';
  if (o.visitorId && o.visitorId === o.codeOwnerId) return 'self';
  return o.existing ? 'keep' : 'set';
}

/**
 * Mail providers anyone can sign up at: two people on gmail.com are not the
 * same company, so the same-domain rule skips them.
 */
export const PUBLIC_MAIL_DOMAINS: ReadonlySet<string> = new Set([
  'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'yahoo.com', 'ymail.com', 'icloud.com', 'me.com', 'mac.com',
  'aol.com', 'proton.me', 'protonmail.com', 'pm.me', 'gmx.com', 'gmx.de', 'gmx.net', 'web.de', 'mail.com', 'zoho.com', 'yandex.com', 'yandex.ru',
  'mail.ru', 'qq.com', '163.com', '126.com', 'fastmail.com', 'hey.com', 'tutanota.com', 'tuta.io', 'hotmail.co.uk', 'yahoo.co.uk', 'outlook.de',
]);

export const domainOf = (email: string): string => email.trim().toLowerCase().split('@').pop() ?? '';

/** The address with dots and +tags taken off the mailbox name (gmail-style), to spot the same person twice. */
export function mailboxKey(email: string): string {
  const [local = '', domain = ''] = email.trim().toLowerCase().split('@');
  return `${local.split('+')[0].replace(/\./g, '')}@${domain}`;
}

export type AttributionVerdict = { ok: true } | { ok: false; reason: 'self' | 'same-domain' | 'same-mailbox' };

/**
 * Whether a new account may count for a referrer. The same account, the same
 * mailbox under another spelling, or the same company domain (not a public
 * mail provider) is refused: that is one person or one team referring itself.
 */
export function attributionVerdict(o: { referrerId: string; referrerEmail: string; userId: string; userEmail: string }): AttributionVerdict {
  if (o.referrerId === o.userId) return { ok: false, reason: 'self' };
  if (mailboxKey(o.referrerEmail) === mailboxKey(o.userEmail)) return { ok: false, reason: 'same-mailbox' };
  const a = domainOf(o.referrerEmail);
  if (a && a === domainOf(o.userEmail) && !PUBLIC_MAIL_DOMAINS.has(a)) return { ok: false, reason: 'same-domain' };
  return { ok: true };
}

export type ReferralStatus = 'signed-up' | 'converted' | 'refused';

/**
 * A conversion paid with a card (or bank account) the referrer or one of their other
 * converted referrals already used is the same payer. Fails closed: a payment whose
 * fingerprint could not be read is not a conversion yet ('unverified'; the referral
 * stays signed up, marked for review, and the next paid invoice tries again).
 */
export function conversionVerdict(o: { cardKey: string | null; referrerCards: readonly string[]; siblingCards: readonly string[] }): { ok: true } | { ok: false; reason: 'same-card' | 'unverified' } {
  if (!o.cardKey) return { ok: false, reason: 'unverified' };
  if (o.referrerCards.includes(o.cardKey) || o.siblingCards.includes(o.cardKey)) return { ok: false, reason: 'same-card' };
  return { ok: true };
}

/** A card fingerprint as stored: hashed again, so the stored value is useless outside Cue. */
export const cardKeyOf = (secret: string, fingerprint: string): string => createHmac('sha256', secret).update(`cue-card-v1:${fingerprint}`).digest('hex').slice(0, 32);

/** Whether the badge shows: always on the trial and read-only (config/plans.ts watermark); a paid plan shows it unless the owner turned it off. */
export const badgeShown = (planId: string, badgeOff: boolean): boolean => !mayHideBadge(planId) || !badgeOff;
/** Whether the owner may turn the badge off: paid plans only. */
export const mayHideBadge = (planId: string): boolean => planId !== 'free' && planId !== 'trial';

/** The landing page the badge and the referral link point at. */
export function landingUrl(frontend: string, code: string, via: RefVia): string {
  const base = frontend.replace(/\/$/, '');
  return `${base}/made-with-cue?ref=${encodeURIComponent(code)}&via=${via}`;
}

export interface ReferralCounts { invited: number; signedUp: number; converted: number }

/** The page's three numbers: refused rows never count; unverified email sign-ups count once verified. */
export function countsOf(visits: number, rows: ReadonlyArray<{ status: ReferralStatus; verified: boolean }>): ReferralCounts {
  const fair = rows.filter((r) => r.status !== 'refused' && r.verified);
  return { invited: Math.max(visits, fair.length), signedUp: fair.length, converted: fair.filter((r) => r.status === 'converted').length };
}

/** Whether a converted referral's reward is due: held long enough, nothing granted yet, a reward configured. */
export function rewardDue(o: { status: ReferralStatus; convertedAt?: Date | null; grantedAt?: Date | null; rewardKind: string; now: Date; holdDays: number }): boolean {
  if (o.rewardKind === 'none' || o.status !== 'converted' || o.grantedAt || !o.convertedAt) return false;
  return o.now.getTime() - o.convertedAt.getTime() >= o.holdDays * 86_400_000;
}

/**
 * The invited guest's own invite link carries an opaque key (`?i=`): an HMAC of the
 * session and their address, so the link never holds the address in any form. At
 * entry the server matches it against the session's guest invitees.
 */
export const inviteHintOf = (secret: string, sessionId: string, email: string): string =>
  createHmac('sha256', secret).update(`cue-invite-v1:${sessionId}:${email.trim().toLowerCase()}`).digest('base64url').slice(0, 22);

export function inviteeOfHint(secret: string, sessionId: string, hint: unknown, invitees: ReadonlyArray<{ email: string; role: string }>): string | null {
  if (typeof hint !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(hint)) return null;
  const got = Buffer.from(hint);
  for (const i of invitees) {
    if (i.role !== 'guest') continue;
    const want = Buffer.from(inviteHintOf(secret, sessionId, i.email));
    if (want.length === got.length && timingSafeEqual(want, got)) return i.email.trim().toLowerCase();
  }
  return null;
}
