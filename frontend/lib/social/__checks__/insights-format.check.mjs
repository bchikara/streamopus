// Pins the words and numbers of the results screens.
//   run (from frontend/):  node --experimental-strip-types --no-warnings lib/social/__checks__/insights-format.check.mjs
import assert from 'node:assert/strict';
import { allowLine, clock, compact, headlineKey, metricValue, niceTicks, notGivenLine, rangeStart, readAgo, rollupSentence, stateLine, watchTime } from '../insightsFormat.ts';

let passed = 0;
const t = (name, fn) => { try { fn(); passed++; } catch (e) { console.error(`FAIL ${name}`); throw e; } };

t('compact numbers', () => assert.deepEqual([950, 1234, 15_400, 250_000, 1_250_000].map(compact), ['950', '1.2K', '15.4K', '250K', '1.3M']));
t('durations', () => assert.deepEqual([clock(65), clock(3725), watchTime(42), watchTime(210), watchTime(12_000)], ['1:05', '1:02:05', '42 min', '3.5 h', '200 h']));
t('missing metric is a dash, not zero', () => { assert.equal(metricValue('views', undefined), '–'); assert.equal(metricValue('views', 0), '0'); });
t('state lines', () => {
  assert.equal(stateLine('not-given', 'TikTok'), 'TikTok does not give this');
  assert.equal(stateLine('needs-reconnect', 'YouTube'), 'Allow results to see this');
});
t('read ago', () => {
  const now = Date.UTC(2026, 11, 1, 12);
  assert.equal(readAgo(new Date(now - 5 * 60_000).toISOString(), now), 'Read 5 min ago');
  assert.equal(readAgo(new Date(now - 3 * 3_600_000).toISOString(), now), 'Read 3 h ago');
  assert.equal(readAgo(null, now), 'Not read yet');
});
t('range start', () => assert.equal(rangeStart('2026-12-01', 28), '2026-11-04'));
t('ticks', () => { assert.deepEqual(niceTicks(930), [0, 250, 500, 750, 1000]); assert.deepEqual(niceTicks(0), [0]); });
t('rollup sentence', () => {
  assert.equal(rollupSentence([{ platformName: 'YouTube', posts: 7, clips: 6, views: 12_300 }, { platformName: 'TikTok', posts: 6, clips: 6, views: 40_000 }]), '12 clips and 1 video earned 12.3K YouTube views and 40K TikTok views.');
  assert.equal(rollupSentence([]), 'Nothing from this recording has been published yet.');
});
t('per-platform metric words: not given listed once, allow names what it unlocks, LinkedIn ranked by impressions', () => {
  const all = (state) => ({ views: state, impressions: state, reach: state, watchMinutes: state, avgViewSec: state, likes: state, comments: state, shares: state, saves: state, clicks: state, subscribersGained: state });
  const li = { ...all('needs-reconnect'), views: 'not-given', watchMinutes: 'not-given', avgViewSec: 'not-given', saves: 'not-given', subscribersGained: 'not-given' };
  assert.equal(notGivenLine('LinkedIn', li), 'LinkedIn does not give views, watch time, avg. view, saves and subscribers gained.');
  assert.equal(notGivenLine('YouTube', all('available')), '');
  assert.equal(allowLine(li), 'Cue needs one more permission to read results.');
  const ig = { ...all('not-given'), likes: 'available', comments: 'available', views: 'needs-reconnect', reach: 'needs-reconnect', saves: 'needs-reconnect' };
  assert.equal(allowLine(ig), 'Views, reach and saves need one more permission.');
  assert.equal(headlineKey({ impressions: 900 }), 'impressions');
  assert.equal(headlineKey({ views: 10, impressions: 900 }), 'views');
  assert.equal(headlineKey({}), 'views');
});

console.log(`${passed} passed`);
