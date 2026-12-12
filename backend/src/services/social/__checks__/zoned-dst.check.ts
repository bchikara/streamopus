// Wall time to instant across DST (services/social/zonedTime.ts wallToUtc, and
// services/inviteEmail.ts bookingSlot through it): both transitions of a
// northern, a European, a southern and a 30-minute-jump zone, plus zones with
// no DST and a :30 offset, each side of the change. A skipped time moves
// forward by the jump; a doubled one takes the first; every other time maps
// exactly (03:00-03:59 on the US spring-forward day was an hour late until
// 2026-12-11). The table (dst-cases.json) is read by frontend lib/social/__checks__/zoned-dst.check.mjs too.
//
//   run (from backend/):  npx tsx src/services/social/__checks__/zoned-dst.check.ts

import fs from 'node:fs';
import path from 'node:path';
import { wallToUtc, zonedParts } from '../zonedTime';
import { bookingSlot } from '../../inviteEmail';

let failed = 0;
const t = (name: string, ok: boolean, detail = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${!ok && detail ? `  ${detail}` : ''}\n`);
};

/** [zone, wall "YYYY-MM-DD HH:MM", expected instant (ISO, UTC), what it is]; shared with the frontend check. */
const TABLE = JSON.parse(fs.readFileSync(path.join(__dirname, 'dst-cases.json'), 'utf8')) as { cases: Array<[string, string, string, string]>; days: Array<[string, string, number]> };
const CASES = TABLE.cases;

const wallOf = (s: string) => {
  const [d, hm] = s.split(' ');
  const [year, month, day] = d.split('-').map(Number);
  const [hour, minute] = hm.split(':').map(Number);
  return { year, month, day, hour, minute };
};

for (const [tz, wall, want, what] of CASES) {
  const got = new Date(wallToUtc(wallOf(wall), tz)).toISOString();
  t(`${tz} ${wall} (${what})`, got === want, `got ${got}, want ${want}`);
}

// Every minute of each change day: the ones that exist read back as themselves, so only the
// skipped minutes (as many as the jump: 60, or 30 on Lord Howe; none on a fall-back day) read otherwise.
const DAYS = TABLE.days;
for (const [tz, day, jump] of DAYS) {
  let off = 0;
  for (let m = 0; m < 1440; m++) {
    const w = { ...wallOf(`${day} 00:00`), hour: Math.floor(m / 60), minute: m % 60 };
    const p = zonedParts(wallToUtc(w, tz), tz);
    if (!(p.year === w.year && p.month === w.month && p.day === w.day && p.hour === w.hour && p.minute === w.minute)) off++;
  }
  t(`${tz} ${day}: every minute that exists maps to itself (${jump} skipped)`, off === jump, `${off} minutes read otherwise`);
}

// Bookings (services/inviteEmail.ts bookingSlot) use the same rule.
const slot = bookingSlot('2026-03-08', '03:30', '04:30', 'America/New_York');
t('booking 03:30-04:30 on the US spring-forward day starts at 03:30 EDT', slot?.start === Date.UTC(2026, 2, 8, 7, 30) && slot?.end === Date.UTC(2026, 2, 8, 8, 30), JSON.stringify(slot));
const skipped = bookingSlot('2026-03-08', '02:30', '03:30', 'America/New_York');
t('booking in the skipped hour moves forward by the jump', skipped?.start === Date.UTC(2026, 2, 8, 7, 30));
const sydney = bookingSlot(new Date('2026-10-04T00:00:00Z'), '03:00', '04:00', 'Australia/Sydney');
t('booking on the Sydney spring-forward day', sydney?.start === Date.UTC(2026, 9, 3, 16, 0) && sydney?.end === Date.UTC(2026, 9, 3, 17, 0));
const odd = bookingSlot('2026-03-08', '09:00', '10:00', 'Not/AZone');
t('an unknown zone reads the times as UTC', odd?.start === Date.UTC(2026, 2, 8, 9, 0));
const overnight = bookingSlot('2026-11-01', '23:00', '01:00', 'America/New_York');
t('a booking past midnight ends the next day', overnight !== null && overnight.end - overnight.start === 2 * 3600_000);

t('a date that is not one: no slot', bookingSlot('not a date', '09:00', '10:00', 'America/New_York') === null);

process.stdout.write(failed ? `zoned-dst: ${failed} failed\n` : 'zoned-dst: all passed\n');
process.exit(failed ? 1 : 0);
