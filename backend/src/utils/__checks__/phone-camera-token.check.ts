// Standalone check for studio phone camera secrets and seats (utils/phoneCameraToken.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/phone-camera-token.check.ts
//
// Asserts: link tokens are 22 url-safe characters, device keys 43, both hashed with their own prefix; malformed
// values never reach a lookup; a link is spendable only while waiting (once, before expiry, not turned off);
// a phone identity can never be an account id; phones sit right after their owner on stage.

import {
  cameraLinkExpiry, cameraLinkState, claimable, hashCameraKey, hashCameraLink, looksLikeCameraKey, looksLikeCameraLink,
  newCameraKey, newCameraLinkToken, ownerOfPhone, phoneIdentity, PHONE_CAMERA_LINK_MINUTES, withPhones,
} from '../phoneCameraToken';
import { hashPhoneToken } from '../phoneUploadToken';

let failed = 0;
let passed = 0;
const t = (name: string, ok: boolean): void => {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}\n`);
};

const now = Date.UTC(2026, 11, 10, 12, 0, 0);
const MIN = 60_000;
const ID = '64b7f0c2a1b2c3d4e5f60718';
const ID2 = '64b7f0c2a1b2c3d4e5f60719';

const a = newCameraLinkToken();
const b = newCameraLinkToken();
t('link token is 22 url-safe characters', /^[A-Za-z0-9_-]{22}$/.test(a.token));
t('two link tokens differ', a.token !== b.token && a.hash !== b.hash);
t('link hash is stable sha-256 hex', /^[0-9a-f]{64}$/.test(a.hash) && hashCameraLink(a.token) === a.hash);
t('link hash differs from a phone-upload hash of the same text', hashCameraLink(a.token) !== hashPhoneToken(a.token));
const k = newCameraKey();
t('device key is 43 url-safe characters (256 bits)', /^[A-Za-z0-9_-]{43}$/.test(k.key));
t('key hash differs from a link hash of the same text', hashCameraKey(k.key) !== hashCameraLink(k.key) && hashCameraKey(k.key) === k.hash);
t('a link token is not a key and the other way round', looksLikeCameraLink(a.token) && !looksLikeCameraKey(a.token) && looksLikeCameraKey(k.key) && !looksLikeCameraLink(k.key));
t('operator objects and junk are refused', [{ $ne: '' }, null, undefined, 42, '', 'x'.repeat(22) + '!', 'a/b'.repeat(8)].every((v) => !looksLikeCameraLink(v) && !looksLikeCameraKey(v)));

const exp = cameraLinkExpiry(now);
t('link opens for its minutes', exp.getTime() - now === PHONE_CAMERA_LINK_MINUTES * MIN);
t('waiting before expiry', cameraLinkState({ expiresAt: exp }, now + MIN) === 'waiting' && claimable({ expiresAt: exp }, now + MIN));
t('expired after', cameraLinkState({ expiresAt: exp }, exp.getTime()) === 'expired' && !claimable({ expiresAt: exp }, exp.getTime()));
t('spent link is connected and cannot be spent again', cameraLinkState({ expiresAt: exp, claimedAt: new Date(now) }, now + MIN) === 'connected' && !claimable({ expiresAt: exp, claimedAt: new Date(now) }, now + MIN));
t('connected stays connected past the link expiry', cameraLinkState({ expiresAt: exp, claimedAt: new Date(now) }, now + 600 * MIN) === 'connected');
t('turned off wins', cameraLinkState({ expiresAt: exp, claimedAt: new Date(now), revokedAt: new Date(now) }, now) === 'revoked' && !claimable({ expiresAt: exp, revokedAt: new Date(now) }, now));

t('phone identity is not an account id', phoneIdentity(ID) === `phone:${ID}` && !/^[0-9a-f]{24}$/.test(phoneIdentity(ID)));
t('owner read back', ownerOfPhone(phoneIdentity(ID)) === ID);
t('not a phone', ownerOfPhone(ID) === null && ownerOfPhone('phone:nope') === null && ownerOfPhone(7) === null && ownerOfPhone('phone:' + ID + 'x') === null);

t('phone seated after its owner', withPhones([ID, ID2], [ID2]).join() === [ID, ID2, phoneIdentity(ID2)].join());
t('phone of someone off stage is not seated', withPhones([ID], [ID2]).join() === ID);
t('a producer\'s phone is seated without them', withPhones([ID], [ID2], [ID2]).join() === [ID, phoneIdentity(ID2)].join());
t('no phones, same stage', withPhones([ID, ID2], []).join() === [ID, ID2].join());

process.stdout.write(`phone-camera-token: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
