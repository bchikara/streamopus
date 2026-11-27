// Standalone check for the sign-in rules (utils/authRules.ts, utils/oneTimeToken.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/auth-rules.check.ts
//
// Asserts: one-time email links are 256-bit, stored only as SHA-256, die when used or expired; sign-up and
// sign-in answers cannot tell accounts apart; Google/GitHub linking needs a provider-verified email, drops the
// password of an unverified account, notifies a verified one, never links a guest; re-authentication rules;
// OAuth state compare; email lookup keys keep old Gmail-normalised accounts reachable.

import {
  canonicalEmail, emailLookupKeys, isReservedEmail, legacyNormalizedEmail, oneTimeTokenState, reauthVerdict,
  signupAction, stateMatches, REAUTH_WINDOW_MS, RESET_TTL_MS, VERIFY_TTL_MS, EMAIL_CHANGE_TTL_MS,
  SIGNIN_FAILED,
} from '../authRules';
import { socialDecision } from '../identityRules';
import { newOneTimeToken, hashOneTimeToken } from '../oneTimeToken';

let failed = 0;
let passed = 0;
const t = (name: string, ok: boolean): void => {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}\n`);
};

const now = Date.UTC(2026, 10, 27, 12, 0, 0);
const MIN = 60_000;

// Token lifecycle
const a = newOneTimeToken();
const b = newOneTimeToken();
t('token is 43 base64url chars (256 bits)', /^[A-Za-z0-9_-]{43}$/.test(a.token));
t('tokens differ', a.token !== b.token && a.hash !== b.hash);
t('hash is sha-256 hex of the token', /^[0-9a-f]{64}$/.test(a.hash) && hashOneTimeToken(a.token) === a.hash);
t('hash does not contain the token', !a.hash.includes(a.token));
t('verify link lasts 24 h', VERIFY_TTL_MS === 24 * 60 * MIN);
t('reset link lasts 1 h', RESET_TTL_MS === 60 * MIN);
t('email change link lasts 1 h', EMAIL_CHANGE_TTL_MS === 60 * MIN);
t('fresh token valid', oneTimeTokenState({ hash: a.hash, expiresAt: new Date(now + RESET_TTL_MS) }, now) === 'valid');
t('token at expiry is expired', oneTimeTokenState({ hash: a.hash, expiresAt: new Date(now) }, now) === 'expired');
t('token past expiry is expired', oneTimeTokenState({ hash: a.hash, expiresAt: new Date(now - 1) }, now) === 'expired');
t('token with no expiry is expired', oneTimeTokenState({ hash: a.hash, expiresAt: null }, now) === 'expired');
t('cleared token is used', oneTimeTokenState({ hash: undefined, expiresAt: new Date(now + MIN) }, now) === 'used');

// Enumeration-safe sign-up decisions (the HTTP answer is identical; only the email differs)
t('new address creates', signupAction(null) === 'create');
t('unverified local account gets a fresh link', signupAction({ provider: 'local', emailVerified: false }) === 'resend-verification');
t('verified account gets a notice', signupAction({ provider: 'local', emailVerified: true }) === 'notify-existing');
t('google account gets a notice', signupAction({ provider: 'google', emailVerified: true }) === 'notify-existing');
t('sign-in failure names no provider', !/github/i.test(SIGNIN_FAILED) && /wrong email or password/i.test(SIGNIN_FAILED));

// OAuth linking rules by email (identity-list rules: identity-rules.check.ts)
const unverifiedLocal = { provider: 'local', emailVerified: false, hasPassword: true };
const verifiedLocal = { provider: 'local', emailVerified: true, hasPassword: true };
const social = (byEmail: typeof verifiedLocal | null, provider: 'google' | 'github', verified: boolean) =>
  socialDecision({ provider, providerEmailVerified: verified, byIdentity: null, byEmail });
t('provider email unverified refused', social(null, 'github', false).action === 'refuse');
t('provider email unverified refused even with account', social(verifiedLocal, 'google', false).action === 'refuse');
t('no account creates', social(null, 'google', true).action === 'create');
const takeover = social(unverifiedLocal, 'google', true);
t('unverified local: link drops password (pre-account takeover)', takeover.action === 'link' && takeover.dropPassword === true);
t('unverified local: no notice to an unproven mailbox', takeover.action === 'link' && takeover.notify === false);
const linked = social(verifiedLocal, 'github', true);
t('verified local: link keeps password', linked.action === 'link' && linked.dropPassword === false);
t('verified local: owner is told (never silent)', linked.action === 'link' && linked.notify === true);
t('guest identity never links', social({ provider: 'guest', emailVerified: true, hasPassword: false }, 'google', true).action === 'refuse');

// Re-authentication
t('password right passes', reauthVerdict({ hasPassword: true, passwordOk: true, now }).ok);
const wrong = reauthVerdict({ hasPassword: true, passwordOk: false, authAtMs: now, now });
t('password wrong fails even with a fresh sign-in', !wrong.ok && wrong.reason === 'password');
t('no password, fresh sign-in passes', reauthVerdict({ hasPassword: false, passwordOk: false, authAtMs: now - 5 * MIN, now }).ok);
t('no password, sign-in at the window edge passes', reauthVerdict({ hasPassword: false, passwordOk: false, authAtMs: now - REAUTH_WINDOW_MS, now }).ok);
const stale = reauthVerdict({ hasPassword: false, passwordOk: false, authAtMs: now - REAUTH_WINDOW_MS - 1, now });
t('no password, old sign-in fails', !stale.ok && stale.reason === 'recent-sign-in');
t('no password, unknown sign-in time fails', !reauthVerdict({ hasPassword: false, passwordOk: false, now }).ok);
t('no password, sign-in time from the future fails', !reauthVerdict({ hasPassword: false, passwordOk: false, authAtMs: now + 10 * MIN, now }).ok);

// OAuth state
t('state equal matches', stateMatches('abcDEF123', 'abcDEF123'));
t('state differs', !stateMatches('abcDEF124', 'abcDEF123'));
t('state missing', !stateMatches(undefined, 'abc'));
t('state empty', !stateMatches('', ''));
t('state object refused', !stateMatches({ $ne: null }, 'abc'));
t('state length differs', !stateMatches('abc', 'abcd'));

// Email forms
t('canonical lowercases and trims', canonicalEmail('  John.Doe+cue@Gmail.com ') === 'john.doe+cue@gmail.com');
t('legacy strips gmail dots and tag', legacyNormalizedEmail('John.Doe+cue@googlemail.com') === 'johndoe@gmail.com');
t('legacy strips outlook tag', legacyNormalizedEmail('me+x@outlook.com') === 'me@outlook.com');
t('legacy keeps other domains', legacyNormalizedEmail('first.last+x@cue.dev') === 'first.last+x@cue.dev');
const keys = emailLookupKeys('John.Doe@gmail.com');
t('lookup tries exact first, then legacy', keys.length === 2 && keys[0] === 'john.doe@gmail.com' && keys[1] === 'johndoe@gmail.com');
t('lookup has one key when forms agree', emailLookupKeys('sam@cue.dev').length === 1);
t('guest address reserved', isReservedEmail('guest-abc@guest.cue.invalid'));
t('test domain reserved', isReservedEmail('a@example.test'));
t('real address not reserved', !isReservedEmail('sam@cue.dev'));

process.stdout.write(`auth-rules: ${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
