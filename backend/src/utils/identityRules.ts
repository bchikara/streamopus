/**
 * Linked sign-in identities (docs/AUTH_FLOWS.md "Google and GitHub"). An
 * account keeps a list of the Google/GitHub identities that may sign in to it
 * (`User.identities`), plus its password if it has one. Pure rules, proven by
 * __checks__/identity-rules.check.ts and google-nonce.check.ts.
 */
import { stateMatches, type SocialProvider } from './authRules';

export interface LinkedIdentity {
  provider: SocialProvider;
  providerId: string;
  /** The verified address the provider gave when it was linked. */
  email?: string;
  linkedAt: Date;
}

/** What the rules read from an account; `provider`/`providerId` are the single pair stored before 2026-11-27. */
export interface IdentityAccount {
  provider: string;
  providerId?: string | null;
  identities?: readonly LinkedIdentity[] | null;
  createdAt?: Date;
}

export const isSocialProvider = (v: unknown): v is SocialProvider => v === 'google' || v === 'github';

export function hasIdentity(list: readonly LinkedIdentity[], provider: SocialProvider, providerId: string): boolean {
  return list.some((i) => i.provider === provider && i.providerId === providerId);
}

/**
 * The account's identities with the old single pair folded in (lazy
 * migration): an account made with Google before the list existed has
 * `provider: 'google', providerId` and an empty list.
 */
export function identitiesOf(account: IdentityAccount): LinkedIdentity[] {
  const list = [...(account.identities ?? [])];
  const legacy = account.providerId && isSocialProvider(account.provider) ? { provider: account.provider, providerId: account.providerId } : null;
  if (legacy && !hasIdentity(list, legacy.provider, legacy.providerId)) {
    list.push({ ...legacy, linkedAt: account.createdAt ?? new Date(0) });
  }
  return list;
}

/** The legacy pair still has to be written into the list. */
export function needsMigration(account: IdentityAccount): boolean {
  return identitiesOf(account).length !== (account.identities ?? []).length;
}

export type SocialDecision =
  | { action: 'signin' }
  | { action: 'create' }
  | { action: 'link'; dropPassword: boolean; notify: boolean }
  | { action: 'refuse'; status: 400 | 403; message: string };

interface EmailMatch { provider: string; emailVerified: boolean; hasPassword: boolean }

const label = (p: SocialProvider) => (p === 'google' ? 'Google' : 'GitHub');

/**
 * Google or GitHub sign-in. An identity already on an account's list signs in
 * to that account (whatever address the provider now reports). Otherwise the
 * provider must vouch for the address, and an existing account with that
 * address gets the identity added to its list: its password is dropped if
 * the account never verified the address (pre-account takeover), and a
 * verified account is told by email. Guest identities never sign in or link.
 */
export function socialDecision(o: {
  provider: SocialProvider;
  providerEmailVerified: boolean;
  byIdentity: { provider: string } | null;
  byEmail: EmailMatch | null;
}): SocialDecision {
  const guestRefusal = { action: 'refuse', status: 403, message: 'This address cannot be used to sign in.' } as const;
  if (o.byIdentity) return o.byIdentity.provider === 'guest' ? guestRefusal : { action: 'signin' };
  if (!o.providerEmailVerified) {
    return { action: 'refuse', status: 400, message: `Your ${label(o.provider)} account has no verified email. Verify one with ${label(o.provider)}, or sign up with email.` };
  }
  if (!o.byEmail) return { action: 'create' };
  if (o.byEmail.provider === 'guest') return guestRefusal;
  return { action: 'link', dropPassword: o.byEmail.hasPassword && !o.byEmail.emailVerified, notify: o.byEmail.emailVerified };
}

export type UnlinkVerdict =
  | { ok: true; remaining: LinkedIdentity[] }
  | { ok: false; status: 404 | 409; reason: 'not-linked' | 'last-method'; message: string };

/** Removing an identity: it must be on the list, and the account must keep another way in (a password or another identity). */
export function unlinkVerdict(list: readonly LinkedIdentity[], hasPassword: boolean, provider: unknown, providerId: unknown): UnlinkVerdict {
  if (!isSocialProvider(provider) || typeof providerId !== 'string' || !hasIdentity(list, provider, providerId)) {
    return { ok: false, status: 404, reason: 'not-linked', message: 'That sign-in method is not linked to your account.' };
  }
  const remaining = list.filter((i) => !(i.provider === provider && i.providerId === providerId));
  if (!hasPassword && remaining.length === 0) {
    return { ok: false, status: 409, reason: 'last-method', message: 'This is your only way to sign in. Add a password or link another account first.' };
  }
  return { ok: true, remaining };
}

/** Every way into the account, for Settings: the password first, then each identity. */
export function signInMethodCount(list: readonly LinkedIdentity[], hasPassword: boolean): number {
  return list.length + (hasPassword ? 1 : 0);
}

export type GoogleTokenVerdict = { ok: true } | { ok: false; reason: 'nonce' | 'csrf'; message: string };

const GOOGLE_RETRY = 'This Google sign-in expired or was started elsewhere. Try again.';

/**
 * Checks around a Google ID token, after its signature and audience. The
 * token's `nonce` must equal the one this browser was given (kept in an
 * HTTP-only cookie), so a token issued for another page or browser cannot be
 * replayed or used for login CSRF. When the request carries Google's
 * `g_csrf_token` (redirect mode posts it), the `g_csrf_token` cookie must hold
 * the same value (double submit).
 */
export function googleTokenVerdict(o: { tokenNonce: unknown; keptNonce: unknown; bodyCsrf: unknown; cookieCsrf: unknown }): GoogleTokenVerdict {
  if (o.bodyCsrf !== undefined && !stateMatches(o.bodyCsrf, o.cookieCsrf)) return { ok: false, reason: 'csrf', message: GOOGLE_RETRY };
  if (!stateMatches(o.tokenNonce, o.keptNonce)) return { ok: false, reason: 'nonce', message: GOOGLE_RETRY };
  return { ok: true };
}
