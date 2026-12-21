// The admin trial funnel's words and CSV (lib/admin/funnelView.ts): shares, gaps, the cohort CSV
// (one line per week, cells that look like formulas defused) and the file name.
//   run (from frontend/):  node --experimental-strip-types --no-warnings lib/admin/__checks__/funnel-view.check.mjs
import assert from 'node:assert/strict';
import { csvName, funnelCsv, gapWords, pct, planName } from '../funnelView.ts';

let passed = 0;
const t = (name, fn) => { try { fn(); passed++; } catch (e) { console.error(`FAIL ${name}`); throw e; } };

t('shares', () => {
  assert.equal(pct(0), '0%');
  assert.equal(pct(0.004), '<1%');
  assert.equal(pct(0.456), '46%');
  assert.equal(pct(1), '100%');
});

t('gaps in plain words', () => {
  assert.equal(gapWords(null), 'not enough data');
  assert.equal(gapWords(0.25), '15 min');
  assert.equal(gapWords(5.4), '5 h');
  assert.equal(gapWords(72), '3.0 days');
});

t('plan names', () => {
  assert.equal(planName('pro'), 'Pro');
  assert.equal(planName('other'), 'other');
});

const steps = ['signed_up', 'verified', 'content'].map((id) => ({ id, label: id, reached: 0, share: 0, fromPrev: 0, medianHoursFromPrev: null }));
const funnel = {
  total: 5, steps, topDrop: null, plans: { trialsEnded: 0, paid: 0, rate: 0, byPlan: [] }, readOnly: { count: 1, share: 0.2 }, weeks: 12, via: 'referral', sources: {},
  cohorts: [{ week: '2026-12-14', signups: 4, reached: { signed_up: 4, verified: 3, content: 1 }, readOnly: 1 }, { week: '=cmd', signups: 0, reached: {}, readOnly: 0 }],
};

t('CSV: header, one line per week, shares to 3 places, formulas defused', () => {
  const lines = funnelCsv(funnel).trimEnd().split('\n');
  assert.equal(lines[0], 'week_starting,signups,verified,verified_share,content,content_share,read_only');
  assert.equal(lines[1], '2026-12-14,4,3,0.750,1,0.250,1');
  assert.equal(lines[2], "'=cmd,0,0,0,0,0,0");
  assert.equal(lines.length, 3);
});

t('file name says the window and source', () => {
  assert.equal(csvName(funnel, '2026-12-20'), 'cue-trial-funnel-12w-referral-2026-12-20.csv');
  assert.equal(csvName({ ...funnel, via: null }, '2026-12-20'), 'cue-trial-funnel-12w-2026-12-20.csv');
});

console.log(`${passed} passed`);
