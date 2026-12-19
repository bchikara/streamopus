// Pins Instagram's active hours on Publish > Audience: UTC hours shown in the viewer's time, busiest three named.
//   run (from frontend/):  node --experimental-strip-types --no-warnings lib/social/__checks__/audience-hours.check.mjs
import assert from 'node:assert/strict';
import { hourLabel, localHour, localHours } from '../audienceHours.ts';

let passed = 0;
const t = (name, fn) => { try { fn(); passed++; } catch (e) { console.error(`FAIL ${name}`); throw e; } };

t('UTC to local: New York in winter (offset +300 min)', () => assert.equal(localHour(19, 300), 14));
t('UTC to local wraps past midnight', () => { assert.equal(localHour(2, 300), 21); assert.equal(localHour(22, -120), 0); });
t('hour labels', () => assert.deepEqual([0, 9, 12, 18, 23].map(hourLabel), ['12 am', '9 am', '12 pm', '6 pm', '11 pm']));
t('24 bars, busiest three in time order', () => {
  const hours = Array.from({ length: 24 }, (_, h) => ({ key: String(h), share: h === 19 ? 1 : h === 20 ? 0.9 : h === 12 ? 0.8 : 0.2 }));
  const { bars, busiest } = localHours(hours, 0);
  assert.equal(bars.length, 24);
  assert.deepEqual(busiest, [12, 19, 20]);
});
t('nothing given: no busiest hours', () => assert.deepEqual(localHours([], 0).busiest, []));
t('junk keys ignored', () => assert.deepEqual(localHours([{ key: '24', share: 1 }, { key: 'x', share: 1 }], 0).busiest, []));

console.log(`audience-hours: ${passed} passed`);
