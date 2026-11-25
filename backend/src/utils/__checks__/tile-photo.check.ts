// Standalone check for the tile photo rules (utils/tilePhoto.ts) and the guest photo period (utils/retention.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/tile-photo.check.ts
//
// Asserts: a photo Cue stores goes out as its served path only; Google and GitHub profile photos pass;
// any other address (bucket links, http, other hosts, scripts) gives initials; the metadata keeps the role;
// a name-only guest's photo is cleared a day after it was added, a real account's never.

import { participantMetadata, tilePhotoOf } from '../tilePhoto';
import { GUEST_PHOTO_HOURS, guestPhotoExpired } from '../retention';

let failed = 0;
let passed = 0;
const t = (name: string, ok: boolean): void => {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}\n`);
};

const own = '/api/user/avatar/0f8fad5b-d9cb-469f-a165-70867728950e.jpg';
t('own photo: its served path', tilePhotoOf(own) === own);
t('own photo with a bad file name: none', tilePhotoOf('/api/user/avatar/../../secret.jpg') === null);
t('own photo, svg: none', tilePhotoOf('/api/user/avatar/0f8fad5b-d9cb-469f-a165-70867728950e.svg') === null);
t('google photo passes', tilePhotoOf('https://lh3.googleusercontent.com/a/abc=s96-c') === 'https://lh3.googleusercontent.com/a/abc=s96-c');
t('github photo passes', tilePhotoOf('https://avatars.githubusercontent.com/u/1?v=4') === 'https://avatars.githubusercontent.com/u/1?v=4');
t('http is refused', tilePhotoOf('http://lh3.googleusercontent.com/a/abc') === null);
t('a lookalike host is refused', tilePhotoOf('https://lh3.googleusercontent.com.evil.example/a') === null);
t('a signed bucket link is refused', tilePhotoOf('https://account.r2.cloudflarestorage.com/bucket/uploads/avatars/x.jpg?X-Amz-Signature=1') === null);
t('credentials in the address are refused', tilePhotoOf('https://user:pass@avatars.githubusercontent.com/u/1') === null);
t('javascript is refused', tilePhotoOf('javascript:alert(1)') === null);
t('nothing gives none', tilePhotoOf(undefined) === null && tilePhotoOf(null) === null && tilePhotoOf('') === null);
t('a very long address is refused', tilePhotoOf(`https://avatars.githubusercontent.com/${'a'.repeat(700)}`) === null);

t('metadata: role and photo', participantMetadata('guest', own) === JSON.stringify({ role: 'guest', photo: own }));
t('metadata: role alone without a photo', participantMetadata('host', undefined) === JSON.stringify({ role: 'host' }));
t('metadata: role alone for a refused photo', participantMetadata('producer', 'https://example.com/me.png') === JSON.stringify({ role: 'producer' }));

const HOUR = 3600 * 1000;
const now = Date.UTC(2026, 10, 25);
const guest = { provider: 'guest', picture: own, updatedAt: new Date(now - 30 * HOUR) };
t('guest photo period is a day', GUEST_PHOTO_HOURS === 24);
t('guest photo older than a day: cleared', guestPhotoExpired(guest, now));
t('guest photo added an hour ago: kept', !guestPhotoExpired({ ...guest, updatedAt: new Date(now - HOUR) }, now));
t('a real account keeps its photo', ['local', 'google', 'github'].every((p) => !guestPhotoExpired({ ...guest, provider: p }, now)));
t('a guest without a stored photo: nothing to clear', !guestPhotoExpired({ ...guest, picture: null }, now));

process.stdout.write(`${failed ? 'FAILED' : 'ALL PASS'}: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
