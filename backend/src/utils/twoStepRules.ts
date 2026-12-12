/**
 * When a sign-in must give a second factor (services/twoStep/gate.ts). Pure.
 *
 * - Password and the email link: always, once two-step is on (GitHub,
 *   Google: the factor guards whatever proves the first one).
 * - Google / GitHub: no second prompt, since the provider already ran its own
 *   sign-in (and often its own two-step), unless the person turned on
 *   "Always ask" or one of their workspaces asks for it after Google/GitHub
 *   (Settings > Team > Team rules).
 * - A device remembered for 30 days after a code is not asked again.
 *
 * Wrong codes per account: MAX_FAILURES in FAILURE_WINDOW_MS locks code
 * entry for the rest of the window, whatever connection they come from
 * (the per-connection limiters stop one machine; this stops many).
 */

export type SignInMethod = 'password' | 'email-link' | 'google' | 'github' | 'sso';
export const SIGN_IN_METHODS: readonly SignInMethod[] = ['password', 'email-link', 'google', 'github', 'sso'];

export const MAX_FAILURES = 10;
export const FAILURE_WINDOW_MS = 15 * 60 * 1000;
export const CHALLENGE_MS = 10 * 60 * 1000;
export const CHALLENGE_MAX_ATTEMPTS = 5;
export const TRUST_DAYS = 30;
export const TRUST_MS = TRUST_DAYS * 24 * 60 * 60 * 1000;
/** A started setup (secret shown, not yet confirmed) lasts this long. */
export const PENDING_MS = 30 * 60 * 1000;

/**
 * Workspace single sign-on (adv-sso): asked like a password, unless the
 * workspace's policy trusts its identity provider's MFA and this sign-in's
 * ID token says MFA was done (`idpMfa`, services/sso/mfa.ts).
 */
export function challengeNeeded(method: SignInMethod, factor: { enabled: boolean; alwaysAsk: boolean }, workspaceAsks: boolean, trustedDevice: boolean, idpMfa = false): boolean {
  if (!factor.enabled || trustedDevice) return false;
  if (method === 'sso') return !idpMfa;
  if (method === 'password' || method === 'email-link') return true;
  return factor.alwaysAsk || workspaceAsks;
}

export function failureVerdict(f: { count?: number; since?: Date | null } | undefined, now: number): { locked: boolean; fresh: boolean } {
  const since = f?.since?.getTime();
  const fresh = !since || now - since > FAILURE_WINDOW_MS;
  if (fresh) return { locked: false, fresh: true };
  return { locked: (f?.count ?? 0) >= MAX_FAILURES, fresh: false };
}

export const TWO_STEP_MESSAGES = {
  prompt: 'Enter the 6-digit code from your authenticator app.',
  wrong: 'That code did not work. Check your authenticator app and try again.',
  locked: 'Too many wrong codes. Wait 15 minutes, then try again.',
  expired: 'This sign-in took too long. Start again.',
  required: 'Your workspace requires two-step sign-in, so it cannot be turned off.',
} as const;
