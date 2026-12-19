// Check for the booking page's time grouping (lib/booking/slots.ts).
//   run (from frontend/): node --experimental-strip-types --no-warnings lib/booking/__checks__/slots.check.mjs
import { groupByDay, timeLabel, zoneChoices } from '../slots.ts';

let failed = 0;
let passed = 0;
const t = (name, ok) => { if (ok) { passed++; return; } failed++; process.stdout.write(`FAIL ${name}\n`); };

// 2027-03-08 23:30 New York = 2027-03-09 04:30 UTC = 05:30 Berlin (Tuesday).
const late = Date.UTC(2027, 2, 9, 4, 30);
const early = Date.UTC(2027, 2, 8, 15, 0);
const ny = groupByDay([late, early], 'America/New_York', 'en-US');
t('same New York day grouped', ny.length === 1 && ny[0].starts[0] === early && ny[0].starts[1] === late);
const berlin = groupByDay([late, early], 'Europe/Berlin', 'en-US');
t('Berlin splits them across two days', berlin.length === 2 && berlin[1].starts[0] === late);
t('day label is the guest\'s day', berlin[1].label.includes('Tue'));
t('time label in the guest\'s zone', timeLabel(late, 'Europe/Berlin', 'en-US') === '5:30 AM');
t('zone list keeps the page zone first', zoneChoices(['Mars/Base', 'UTC'])[0] === 'Mars/Base');

process.stdout.write(`${failed ? 'FAILED' : 'ALL PASS'}: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
