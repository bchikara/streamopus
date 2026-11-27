/**
 * Pure sign-in rules shared by the auth controllers (docs/AUTH_FLOWS.md).
 * Kept free of the database so __checks__/auth-rules.check.ts can prove them.
 */

/** One answer for every failed password sign-in, so it never tells who has an account or how they sign in. */
export const SIGNIN_FAILED = 'Wrong email or password. If you signed up with Google, use the Google button.';

/** Signing up answers the same whether or not the address already has an account. */
export const SIGNUP_SENT = 'Check your email to finish signing up.';

export const FORGOT_SENT = 'If an account exists with this email, a password reset link has been sent.';

export const RESEND_SENT = 'If that address has an account waiting to be verified, a new link is on its way.';

export const EMAIL_CHANGE_SENT = 'Check the new address for a link to confirm the change.';

export const VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
export const RESET_TTL_MS = 60 * 60 * 1000;
export const EMAIL_CHANGE_TTL_MS = 60 * 60 * 1000;
/** Deleting the account or changing its email without a password needs a sign-in this recent. */
export const REAUTH_WINDOW_MS = 10 * 60 * 1000;

/**
 * The address as stored: trimmed and lowercased, nothing else. The old
 * validator normalizeEmail() also removed Gmail dots and "+tags", which made
 * the same person's Google sign-in or workspace invite miss their account.
 */
export function canonicalEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/** Lookup keys for an address: the canonical form, then the legacy normalised form accounts made before were stored under. */
export function emailLookupKeys(raw: string): string[] {
  const exact = canonicalEmail(raw);
  const legacy = legacyNormalizedEmail(exact);
  return legacy !== exact ? [exact, legacy] : [exact];
}

const GMAIL = ['gmail.com', 'googlemail.com'];
const OUTLOOK = ['hotmail.com', 'live.com', 'outlook.com', 'msn.com', 'passport.com'];
const YAHOO = ['yahoo.com', 'ymail.com', 'rocketmail.com'];
const ICLOUD = ['icloud.com', 'me.com', 'mac.com'];

/** What express-validator normalizeEmail() (default options) stored before 2026-11-27. */
export function legacyNormalizedEmail(raw: string): string {
  const email = canonicalEmail(raw);
  const at = email.lastIndexOf('@');
  if (at < 1) return email;
  let local = email.slice(0, at);
  let domain = email.slice(at + 1);
  if (GMAIL.includes(domain)) {
    local = local.split('+')[0].replace(/\./g, '');
    domain = 'gmail.com';
  } else if (OUTLOOK.includes(domain) || ICLOUD.includes(domain)) {
    local = local.split('+')[0];
  } else if (YAHOO.includes(domain)) {
    local = local.split('-')[0];
  }
  return local ? `${local}@${domain}` : email;
}

/** Account-free guest identities and test domains are never a real sign-up address. */
export function isReservedEmail(raw: string): boolean {
  const domain = canonicalEmail(raw).split('@')[1] ?? '';
  return domain === 'invalid' || domain.endsWith('.invalid') || domain === 'example.test' || domain.endsWith('.test');
}

export type OneTimeTokenState = 'valid' | 'expired' | 'used';

/** A one-time email link: cleared once used, dead after its expiry. */
export function oneTimeTokenState(stored: { hash?: string | null; expiresAt?: Date | null }, now: number): OneTimeTokenState {
  if (!stored.hash) return 'used';
  if (!stored.expiresAt || stored.expiresAt.getTime() <= now) return 'expired';
  return 'valid';
}

export type SignupAction = 'create' | 'resend-verification' | 'notify-existing';

/**
 * What signing up does with an address. The HTTP answer is always the same
 * (SIGNUP_SENT); only the email differs: an unverified account gets a fresh
 * verification link, anyone else a note that they already have an account.
 */
export function signupAction(existing: { emailVerified: boolean; provider: string } | null): SignupAction {
  if (!existing) return 'create';
  if (existing.provider === 'local' && !existing.emailVerified) return 'resend-verification';
  return 'notify-existing';
}

export type SocialProvider = 'google' | 'github';

export type LinkDecision =
  | { action: 'create' }
  | { action: 'signin' }
  | { action: 'link'; dropPassword: boolean; notify: boolean }
  | { action: 'refuse'; status: 400 | 403; message: string };

interface ExistingAccount { provider: string; emailVerified: boolean; hasPassword: boolean }

/**
 * Google or GitHub sign-in for an email. The provider must vouch for the
 * address (verified), otherwise nothing links. An existing Cue account with
 * that address links only because the provider proved the mailbox; if the Cue
 * account never verified it, its password is dropped (whoever set it may not
 * own the mailbox: pre-account takeover). A real account is always told by
 * email that a new way in was added, so linking is never silent.
 */
export function socialLinkDecision(existing: ExistingAccount | null, provider: SocialProvider, providerEmailVerified: boolean): LinkDecision {
  if (!providerEmailVerified) return { action: 'refuse', status: 400, message: `Your ${label(provider)} account has no verified email. Verify one with ${label(provider)}, or sign up with email.` };
  if (!existing) return { action: 'create' };
  if (existing.provider === 'guest') return { action: 'refuse', status: 403, message: 'This address cannot be used to sign in.' };
  if (existing.provider === provider) return { action: 'signin' };
  return { action: 'link', dropPassword: existing.hasPassword && !existing.emailVerified, notify: existing.emailVerified };
}

const label = (p: SocialProvider) => (p === 'google' ? 'Google' : 'GitHub');

export type ReauthVerdict = { ok: true } | { ok: false; reason: 'password' | 'recent-sign-in' };

/**
 * Re-authentication before deleting the account or changing its email:
 * accounts with a password type it again; accounts without one (Google or
 * GitHub only) must have signed in within the last REAUTH_WINDOW_MS.
 */
export function reauthVerdict(o: { hasPassword: boolean; passwordOk: boolean; authAtMs?: number; now: number }): ReauthVerdict {
  if (o.hasPassword) return o.passwordOk ? { ok: true } : { ok: false, reason: 'password' };
  if (o.authAtMs !== undefined && o.now - o.authAtMs <= REAUTH_WINDOW_MS && o.authAtMs <= o.now + 60_000) return { ok: true };
  return { ok: false, reason: 'recent-sign-in' };
}

/** OAuth `state` / PKCE verifier compare in constant time; missing or different is a refusal. */
export function stateMatches(sent: unknown, kept: unknown): boolean {
  if (typeof sent !== 'string' || typeof kept !== 'string' || !sent || sent.length !== kept.length) return false;
  let diff = 0;
  for (let i = 0; i < sent.length; i++) diff |= sent.charCodeAt(i) ^ kept.charCodeAt(i);
  return diff === 0;
}
