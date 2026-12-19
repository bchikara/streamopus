// The trial and read-only banners say only what the account's access says (lib/billing/accessView.ts), and the
// upgrade dialog reads the server's 402 refusals (lib/billing/paywall.ts).
//   run (from frontend/):  node --experimental-strip-types --no-warnings lib/billing/__checks__/access-view.check.mjs
import assert from 'node:assert/strict';
import { bannerOf, daysLeftOf, keptLine, planStatusLine, readOnlyLine, trialLine, CHOOSE_PLAN_HREF } from '../accessView.ts';
import { paywallOf } from '../paywall.ts';

let passed = 0;
const t = (name, fn) => { try { fn(); passed++; } catch (e) { console.error(`FAIL ${name}`); throw e; } };

const now = new Date('2026-12-19T12:00:00Z');
const trial = (daysLeft, trialEndsAt = '2027-01-02T12:00:00Z') => ({ state: 'trial', planId: 'trial', trialEndsAt, daysLeft, reason: null, keptUntil: null });
const readOnly = (reason = 'trial-ended') => ({ state: 'read-only', planId: 'free', trialEndsAt: '2026-12-01T00:00:00Z', daysLeft: null, reason, keptUntil: '2027-03-01T00:00:00Z' });
const paid = { state: 'paid', planId: 'pro', trialEndsAt: null, daysLeft: null, reason: null, keptUntil: null };

t('trial: days left from the server, last day said plainly', () => {
  assert.equal(trialLine(trial(14), now), '14 days left in your trial');
  assert.equal(trialLine(trial(1), now), 'Last day of your trial');
  assert.equal(daysLeftOf(trial(null, '2026-12-22T00:00:00Z'), now), 3);
  assert.equal(daysLeftOf(paid, now), null);
});

t('the trial banner is on Today only; the read-only banner everywhere', () => {
  assert.equal(bannerOf(trial(5), now, true)?.text, '5 days left in your trial');
  assert.equal(bannerOf(trial(5), now, false), null);
  const ro = bannerOf(readOnly(), now, false);
  assert.equal(ro?.kind, 'read-only');
  assert.equal(ro?.href, CHOOSE_PLAN_HREF);
  assert.equal(ro?.cta, 'Choose a plan');
  assert.equal(bannerOf(paid, now, true), null);
  assert.equal(bannerOf(null, now, true), null);
});

t('read-only says what still works before what stopped, and why', () => {
  const line = readOnlyLine(readOnly());
  assert.ok(line.startsWith('Your trial has ended. Your account is read-only: you can watch and download everything.'));
  assert.ok(line.includes('Choose a plan to record, go live, export and publish again.'));
  assert.ok(readOnlyLine(readOnly('plan-ended')).startsWith('Your plan has ended.'));
  assert.equal(keptLine(readOnly()), 'Your files are kept until at least March 1, 2027.');
  assert.equal(keptLine({ keptUntil: null }), null);
});

t('Settings > Plan line for each state', () => {
  assert.ok(planStatusLine(trial(3), now)?.includes('It ends on January 2, 2027.'));
  assert.ok(planStatusLine(readOnly(), now)?.includes('kept until at least'));
  assert.equal(planStatusLine(paid, now), null);
});

t('402 refusals become one upgrade prompt with the server message', () => {
  const ro = paywallOf(402, { success: false, code: 'read-only', action: 'export', message: 'Your free trial has ended, so exporting is paused.' });
  assert.deepEqual(ro, { kind: 'read-only', message: 'Your free trial has ended, so exporting is paused.', action: 'export', feature: undefined });
  assert.equal(paywallOf(402, { code: 'plan-feature', feature: 'webinars', message: 'Webinars are part of the Business plan.' })?.kind, 'plan-feature');
  assert.equal(paywallOf(402, { code: 'plan-limit', message: 'Used up.' })?.kind, 'limit');
  assert.equal(paywallOf(402, { error: 'Live hours used.', limit: 'stream' })?.message, 'Live hours used.');
  assert.equal(paywallOf(403, { code: 'read-only', message: 'x' }), null);
  assert.equal(paywallOf(402, null), null);
  assert.equal(paywallOf(402, { code: 'read-only' })?.message.length > 0, true, 'a fallback sentence when the server sent none');
});

console.log(`${passed} passed`);
