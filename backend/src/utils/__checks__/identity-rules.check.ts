// Standalone check for linked sign-in identities (utils/identityRules.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/identity-rules.check.ts
//
// Asserts: an account from before the list keeps its single Google/GitHub pair (lazy migration, no duplicate);
// an identity on the list signs in whatever address the provider now reports; anything else links only by a
// provider-verified email (dropping the password of an unverified account, telling a verified one); guests
// never sign in or link; unlinking needs the identity on the list and never removes the last way in.

import {
  hasIdentity, identitiesOf, needsMigration, signInMethodCount, socialDecision, unlinkVerdict, type LinkedIdentity,
} from '../identityRules';

let failed = 0;
let passed = 0;
const t = (name: string, ok: boolean): void => {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}\n`);
};

const at = new Date(Date.UTC(2026, 0, 1));
const google: LinkedIdentity = { provider: 'google', providerId: 'g-1', email: 'sam@cue.dev', linkedAt: at };
const github: LinkedIdentity = { provider: 'github', providerId: '42', email: 'sam@cue.dev', linkedAt: at };

// Lazy migration
const legacy = { provider: 'google', providerId: 'g-1', identities: [], createdAt: at };
t('legacy pair becomes an identity', identitiesOf(legacy).length === 1 && hasIdentity(identitiesOf(legacy), 'google', 'g-1'));
t('legacy pair keeps the account date as linkedAt', identitiesOf(legacy)[0].linkedAt.getTime() === at.getTime());
t('legacy account needs migration', needsMigration(legacy));
t('migrated account is not duplicated', identitiesOf({ provider: 'google', providerId: 'g-1', identities: [google] }).length === 1);
t('migrated account needs nothing', !needsMigration({ provider: 'google', providerId: 'g-1', identities: [google] }));
t('email account has no identities', identitiesOf({ provider: 'local', providerId: null }).length === 0);
t('guest marker is never an identity', identitiesOf({ provider: 'guest', providerId: 'x' }).length === 0);
t('a list without legacy pair is kept as is', identitiesOf({ provider: 'local', identities: [google, github] }).length === 2);
t('identity match needs provider and id', !hasIdentity([google], 'github', 'g-1') && !hasIdentity([google], 'google', 'g-2'));

// Sign-in decisions
const verified = { provider: 'local', emailVerified: true, hasPassword: true };
const unverified = { provider: 'local', emailVerified: false, hasPassword: true };
t('listed identity signs in', socialDecision({ provider: 'google', providerEmailVerified: true, byIdentity: { provider: 'local' }, byEmail: null }).action === 'signin');
t('listed identity signs in even when the provider email is unverified now', socialDecision({ provider: 'github', providerEmailVerified: false, byIdentity: { provider: 'google' }, byEmail: null }).action === 'signin');
t('listed identity on a guest is refused', socialDecision({ provider: 'google', providerEmailVerified: true, byIdentity: { provider: 'guest' }, byEmail: null }).action === 'refuse');
t('unlisted, unverified provider email is refused', socialDecision({ provider: 'github', providerEmailVerified: false, byIdentity: null, byEmail: verified }).action === 'refuse');
t('unlisted, no account: create', socialDecision({ provider: 'google', providerEmailVerified: true, byIdentity: null, byEmail: null }).action === 'create');
const link = socialDecision({ provider: 'github', providerEmailVerified: true, byIdentity: null, byEmail: verified });
t('unlisted, verified account: link with notice, keep password', link.action === 'link' && link.notify && !link.dropPassword);
const takeover = socialDecision({ provider: 'google', providerEmailVerified: true, byIdentity: null, byEmail: unverified });
t('unlisted, unverified account: link, drop password, no notice', takeover.action === 'link' && takeover.dropPassword && !takeover.notify);
const relink = socialDecision({ provider: 'google', providerEmailVerified: true, byIdentity: null, byEmail: { provider: 'google', emailVerified: true, hasPassword: false } });
t('unlinked Google with the same address links again, with a notice', relink.action === 'link' && relink.notify);
t('guest by email never links', socialDecision({ provider: 'google', providerEmailVerified: true, byIdentity: null, byEmail: { provider: 'guest', emailVerified: true, hasPassword: false } }).action === 'refuse');

// Unlinking
const only = unlinkVerdict([google], false, 'google', 'g-1');
t('last method (no password) is refused 409', !only.ok && only.status === 409 && only.reason === 'last-method');
const withPassword = unlinkVerdict([google], true, 'google', 'g-1');
t('with a password the only identity can go', withPassword.ok && withPassword.remaining.length === 0);
const two = unlinkVerdict([google, github], false, 'github', '42');
t('another identity keeps a way in', two.ok && two.remaining.length === 1 && two.remaining[0].provider === 'google');
const missing = unlinkVerdict([google], true, 'github', '42');
t('identity not on the list is 404', !missing.ok && missing.status === 404 && missing.reason === 'not-linked');
t('unknown provider is 404', !unlinkVerdict([google], true, 'twitter', 'g-1').ok);
t('non-string id is 404', !unlinkVerdict([google], true, 'google', 7).ok);
t('another id of the same provider is 404', !unlinkVerdict([google], true, 'google', 'g-2').ok);
t('method count includes the password', signInMethodCount([google], true) === 2 && signInMethodCount([], true) === 1);

process.stdout.write(`identity-rules: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
