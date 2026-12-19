// Standalone check for the results maths (pure).
//
//   run (from backend/):  npx tsx src/services/social/metrics/__checks__/metrics-math.check.ts
//
// Pins with numbers: range gains from lifetime totals (end minus the
// reading before the range); a post published in the range counts from
// zero; a post older than its first reading counts from that reading and
// says so (partial, since); a count the platform lowered never shows as a
// negative gain; daily gains spread evenly over days between readings;
// readings cadence by age and failure backoff; views-weighted average
// view duration; Spearman with ties; the verdict's minimum of 8 clips.

import assert from 'node:assert/strict';
import { check, done } from '../../__checks__/stub';
import {
  addDays, dailyGains, dayList, failureDelay, milestone, nextFetchDelay, rangeGain, ranks, spearman, sumValues, valueAt, verdict, weightedAvgViewSec, type Snap,
} from '../snapshotMath';

const H = 3_600_000;
const snaps: Snap[] = [
  { day: '2026-11-01', values: { views: 100, likes: 10 } },
  { day: '2026-11-02', values: { views: 250, likes: 20 } },
  { day: '2026-11-05', values: { views: 400, likes: 26 } },
  { day: '2026-11-10', values: { views: 390, likes: 30 } },
];

async function main(): Promise<void> {
  await check('day helpers', () => {
    assert.equal(addDays('2026-11-30', 1), '2026-12-01');
    assert.deepEqual(dayList('2026-11-29', '2026-12-02'), ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02']);
  });

  await check('range gain: end minus the reading before the range', () => {
    const g = rangeGain(snaps, '2026-11-02', '2026-11-05', '2026-11-01');
    assert.deepEqual(g, { values: { views: 300, likes: 16 }, partial: false });
  });

  await check('range gain: published in the range counts from zero', () => {
    assert.deepEqual(rangeGain(snaps, '2026-10-25', '2026-11-02', '2026-11-01').values, { views: 250, likes: 20 });
  });

  await check('range gain: posted long before the first reading counts from that reading, partial', () => {
    const g = rangeGain(snaps, '2026-10-25', '2026-11-05', '2026-09-01');
    assert.deepEqual(g, { values: { views: 300, likes: 16 }, partial: true, since: '2026-11-01' });
  });

  await check('range gain: a lowered count is 0, not negative', () => {
    assert.deepEqual(rangeGain(snaps, '2026-11-06', '2026-11-10', '2026-11-01').values, { views: 0, likes: 4 });
  });

  await check('range gain: no reading in the range = unknown', () => {
    assert.deepEqual(rangeGain(snaps, '2026-11-11', '2026-11-20', '2026-11-01'), { values: {}, partial: false });
  });

  await check('range gain: a metric missing before the range (newly granted) is partial', () => {
    const s: Snap[] = [{ day: '2026-11-01', values: { views: 10 } }, { day: '2026-11-03', values: { views: 30, shares: 5 } }];
    const g = rangeGain(s, '2026-11-02', '2026-11-03', '2026-11-01');
    assert.deepEqual(g, { values: { views: 20, shares: 5 }, partial: true });
  });

  await check('daily gains: first day from zero, gaps shared out evenly, drops are 0', () => {
    const g = dailyGains(snaps, '2026-11-01');
    assert.deepEqual(g.get('2026-11-01'), { views: 100, likes: 10 });
    assert.deepEqual(g.get('2026-11-02'), { views: 150, likes: 10 });
    assert.deepEqual(g.get('2026-11-03'), { views: 50, likes: 2 });
    assert.deepEqual(g.get('2026-11-05'), { views: 50, likes: 2 });
    assert.equal(g.get('2026-11-07')?.views, 0);
    assert.equal(g.get('2026-11-07')?.likes, 0.8);
    const total = [...g.values()].reduce((a, v) => a + (v.views ?? 0), 0);
    assert.equal(total, 400, 'the sum of daily views is the peak total (the later drop is not subtracted)');
  });

  await check('daily gains: published 2 days before the first reading, spread over those days', () => {
    const g = dailyGains([{ day: '2026-11-03', values: { views: 90 } }], '2026-11-02');
    assert.deepEqual([g.get('2026-11-02'), g.get('2026-11-03')], [{ views: 45 }, { views: 45 }]);
    assert.equal(dailyGains([{ day: '2026-11-09', values: { views: 90 } }], '2026-11-01').size, 0, 'unknown start: no invented history');
  });

  await check('value at, milestone a week in', () => {
    assert.deepEqual(valueAt(snaps, '2026-11-04'), { views: 250, likes: 20 });
    assert.equal(valueAt(snaps, '2026-10-01'), null);
    assert.equal(milestone(snaps, '2026-11-01', 7)?.day, '2026-11-10');
    assert.equal(milestone(snaps, '2026-11-01', 30), null);
  });

  await check('cadence by age, backoff by failures', () => {
    assert.equal(nextFetchDelay(5 * H), H);
    assert.equal(nextFetchDelay(3 * 24 * H), 6 * H);
    assert.equal(nextFetchDelay(10 * 24 * H), 24 * H);
    assert.equal(nextFetchDelay(60 * 24 * H), 72 * H);
    assert.equal(nextFetchDelay(200 * 24 * H), 7 * 24 * H);
    assert.deepEqual([1, 2, 3, 10].map(failureDelay), [15 * 60_000, 30 * 60_000, 60 * 60_000, 24 * H]);
  });

  await check('sums of one platform; weighted average view duration', () => {
    assert.deepEqual(sumValues([{ views: 10, shares: 1 }, { views: 5 }]), { views: 15, shares: 1 });
    assert.equal(weightedAvgViewSec([{ avgViewSec: 30, views: 100 }, { avgViewSec: 60, views: 300 }, { avgViewSec: 999 }]), 52.5);
    assert.equal(weightedAvgViewSec([]), null);
  });

  await check('spearman: perfect, reversed, ties, too few', () => {
    assert.deepEqual(ranks([10, 20, 20, 5]), [2, 3.5, 3.5, 1]);
    assert.equal(spearman([1, 2, 3, 4], [10, 40, 90, 160]), 1);
    assert.equal(spearman([1, 2, 3, 4], [4, 3, 2, 1]), -1);
    assert.equal(Math.round((spearman([90, 80, 70, 60, 50], [1000, 3000, 900, 200, 100]) ?? 0) * 100) / 100, 0.9);
    assert.equal(spearman([1, 2], [1, 2]), null);
    assert.equal(spearman([5, 5, 5], [1, 2, 3]), null);
  });

  await check('verdict waits for 8 clips', () => {
    assert.match(verdict(0.9, 7), /^Not enough yet: 7 of 8/);
    assert.equal(verdict(0.6, 8), 'Higher-scored moments clearly got more views.');
    assert.equal(verdict(0.05, 12), 'So far the moment score does not predict views.');
    assert.match(verdict(-0.4, 12), /wrong way/);
  });

  done();
}

main().catch((e: unknown) => { process.stderr.write(`${(e as Error).stack ?? String(e)}\n`); process.exit(1); });
