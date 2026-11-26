// Standalone check for "From your phone" link tokens (utils/phoneUploadToken.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/phone-upload-token.check.ts
//
// Asserts: tokens are 22 url-safe characters (128 bits), unique, only their hash is used; malformed tokens and
// operator objects never reach a lookup; a link works for exactly 30 minutes; turned off wins over expired.

import { hashPhoneToken, looksLikePhoneToken, newPhoneToken, PHONE_LINK_MINUTES, phoneLinkExpiry, phoneLinkState } from '../phoneUploadToken';
import { hashReviewToken } from '../reviewToken';

let failed = 0;
let passed = 0;
const t = (name: string, ok: boolean): void => {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}\n`);
};

const now = Date.UTC(2026, 10, 25, 12, 0, 0);
const MIN = 60_000;

const a = newPhoneToken();
const b = newPhoneToken();
t('token is 22 url-safe characters', /^[A-Za-z0-9_-]{22}$/.test(a.token));
t('two tokens differ', a.token !== b.token && a.hash !== b.hash);
t('hash is sha-256 hex', /^[0-9a-f]{64}$/.test(a.hash));
t('hash is stable', hashPhoneToken(a.token) === a.hash);
t('hash is not the token', !a.hash.includes(a.token));
t('hash differs from a review-link hash of the same text', hashPhoneToken(a.token) !== hashReviewToken(a.token));
t('a made token looks like one', looksLikePhoneToken(a.token));
t('short string refused', !looksLikePhoneToken('abc'));
t('operator object refused', !looksLikePhoneToken({ $ne: null }));
t('array refused', !looksLikePhoneToken([a.token]));
t('23 characters refused', !looksLikePhoneToken(`${a.token}x`));
t('slash refused', !looksLikePhoneToken(`${a.token.slice(0, 21)}/`));

t('30 minutes', PHONE_LINK_MINUTES === 30);
const expiresAt = phoneLinkExpiry(now);
t('expiry is now + 30 min', expiresAt.getTime() === now + 30 * MIN);
t('open right after making', phoneLinkState({ expiresAt }, now) === 'open');
t('open at 29:59', phoneLinkState({ expiresAt }, now + 30 * MIN - 1000) === 'open');
t('expired at 30:00', phoneLinkState({ expiresAt }, now + 30 * MIN) === 'expired');
t('expired later', phoneLinkState({ expiresAt }, now + 31 * MIN) === 'expired');
t('revoked while open', phoneLinkState({ expiresAt, revokedAt: new Date(now + MIN) }, now + 2 * MIN) === 'revoked');
t('revoked wins over expired', phoneLinkState({ expiresAt, revokedAt: new Date(now + MIN) }, now + 40 * MIN) === 'revoked');
t('null revokedAt is open', phoneLinkState({ expiresAt, revokedAt: null }, now) === 'open');

process.stdout.write(`${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
