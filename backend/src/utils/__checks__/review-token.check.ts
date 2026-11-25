// Standalone check for review link tokens and reviewer keys (utils/reviewToken.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/review-token.check.ts
//
// Asserts: tokens are 43 url-safe characters, unique, and only their hash is used; malformed tokens never reach
// a lookup; reviewer ids are scoped to the link and need a well-formed key; revoked beats expired; expiry choices
// are 1/7/30 days or none; dead links are kept 30 days; reviewer names are cleaned to one line.

import { cleanReviewerName, DEAD_LINK_KEEP_DAYS, expiryFrom, hashReviewToken, linkState, looksLikeToken, newReviewToken, purgeAtOf, reviewerIdOf } from '../reviewToken';

let failed = 0;
let passed = 0;
const t = (name: string, ok: boolean): void => {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}\n`);
};

const DAY = 24 * 3600 * 1000;
const now = Date.UTC(2026, 10, 25);

const a = newReviewToken();
const b = newReviewToken();
t('token is 43 url-safe characters', /^[A-Za-z0-9_-]{43}$/.test(a.token));
t('two tokens differ', a.token !== b.token && a.hash !== b.hash);
t('hash is sha-256 hex', /^[0-9a-f]{64}$/.test(a.hash));
t('hash is stable', hashReviewToken(a.token) === a.hash);
t('hash is not the token', a.hash !== a.token && !a.hash.includes(a.token));
t('a made token looks like one', looksLikeToken(a.token));
t('short string refused', !looksLikeToken('abc'));
t('operator object refused', !looksLikeToken({ $ne: null }));
t('token with a slash refused', !looksLikeToken(`${a.token.slice(0, 42)}/`));
t('44 characters refused', !looksLikeToken(`${a.token}x`));

const key = 'k'.repeat(40);
t('reviewer id from a good key', typeof reviewerIdOf(key, 'share1') === 'string');
t('reviewer id is stable', reviewerIdOf(key, 'share1') === reviewerIdOf(key, 'share1'));
t('reviewer id is scoped to the link', reviewerIdOf(key, 'share1') !== reviewerIdOf(key, 'share2'));
t('reviewer id never contains the key', !(reviewerIdOf(key, 'share1') ?? '').includes(key));
t('missing key: no id', reviewerIdOf(undefined, 'share1') === null);
t('short key: no id', reviewerIdOf('short', 'share1') === null);
t('key with spaces: no id', reviewerIdOf(`${'a'.repeat(35)} bad`, 'share1') === null);

t('open with no dates', linkState({}, now) === 'open');
t('open before expiry', linkState({ expiresAt: new Date(now + DAY) }, now) === 'open');
t('expired at expiry', linkState({ expiresAt: new Date(now) }, now) === 'expired');
t('revoked', linkState({ revokedAt: new Date(now - DAY) }, now) === 'revoked');
t('revoked beats expired', linkState({ revokedAt: new Date(now - DAY), expiresAt: new Date(now - 2 * DAY) }, now) === 'revoked');

t('no expiry: null', expiryFrom(undefined, now) === null && expiryFrom(null, now) === null && expiryFrom('never', now) === null);
t('7 days', expiryFrom(7, now)?.getTime() === now + 7 * DAY);
t('1 and 30 days allowed', expiryFrom(1, now) instanceof Date && expiryFrom(30, now) instanceof Date);
t('3 days refused', expiryFrom(3, now) === undefined);
t('string number refused', expiryFrom('7', now) === undefined);
t('negative refused', expiryFrom(-1, now) === undefined);

t('dead links kept 30 days', DEAD_LINK_KEEP_DAYS === 30);
t('purge after revoke', purgeAtOf({ revokedAt: new Date(now) })?.getTime() === now + 30 * DAY);
t('purge after expiry', purgeAtOf({ expiresAt: new Date(now) })?.getTime() === now + 30 * DAY);
t('no purge while open with no end', purgeAtOf({}) === null);

t('name trimmed', cleanReviewerName('  Sam   Lee ') === 'Sam Lee');
t('name one line', cleanReviewerName('Sam\nLee') === 'Sam Lee');
t('empty name refused', cleanReviewerName('   ') === null && cleanReviewerName(42) === null);
t('long name cut to 60', (cleanReviewerName('x'.repeat(100)) ?? '').length === 60);

process.stdout.write(`${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
