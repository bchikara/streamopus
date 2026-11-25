// Standalone check for the retention rules (utils/retention.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/retention.check.ts
//
// Asserts: a name-only guest unused for 90 days goes; any recent sign-in, seat or change keeps them;
// a guest in any recording or owning shows is kept forever; a real account is never touched.

import { GUEST_INACTIVE_DAYS, cutoff, guestExpired, lastActive } from '../retention';

let failed = 0;
let passed = 0;
const t = (name: string, ok: boolean): void => {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}\n`);
};

const DAY = 24 * 3600 * 1000;
const now = Date.UTC(2026, 10, 25);
const ago = (days: number) => new Date(now - days * DAY);
const guest = { provider: 'guest', updatedAt: ago(120), lastSignIn: null, lastSeat: null, hasRecordings: false, ownsShows: false };

t('period is 90 days', GUEST_INACTIVE_DAYS === 90);
t('unused 120 days: deleted', guestExpired(guest, now));
t('exactly 90 days: deleted', guestExpired({ ...guest, updatedAt: ago(90) }, now));
t('89 days: kept', !guestExpired({ ...guest, updatedAt: ago(89) }, now));
t('signed in 10 days ago: kept', !guestExpired({ ...guest, lastSignIn: ago(10) }, now));
t('entered a session 30 days ago: kept', !guestExpired({ ...guest, lastSeat: ago(30) }, now));
t('in a recording: kept, however old', !guestExpired({ ...guest, updatedAt: ago(3000), hasRecordings: true }, now));
t('owns shows: kept', !guestExpired({ ...guest, ownsShows: true }, now));
t('a real account is never a guest to delete', ['local', 'google', 'github'].every((p) => !guestExpired({ ...guest, provider: p, updatedAt: ago(3000) }, now)));
t('last active is the newest sign', lastActive({ updatedAt: ago(100), lastSignIn: ago(50), lastSeat: ago(70) }) === ago(50).getTime());
t('cutoff', cutoff(now, 7).getTime() === now - 7 * DAY);

process.stdout.write(`${failed ? 'FAILED' : 'ALL PASS'}: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
