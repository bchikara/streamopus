// The pricing page's cards come from backend config/plans.ts and nothing else (lib/billing/pricingView.ts),
// and the page makes no claim for a feature Cue does not have.
//   run (from frontend/):  node --experimental-strip-types --no-warnings lib/billing/__checks__/pricing-view.check.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cardOf, storageText, trialSummary } from '../pricingView.ts';
import { stripTypeScriptTypes } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
// backend/src/config/plans.ts itself (the backend is CommonJS, so it is read and loaded as a module here).
const plansTs = fs.readFileSync(path.resolve(here, '../../../../backend/src/config/plans.ts'), 'utf8');
const { PLANS } = await import(`data:text/javascript,${encodeURIComponent(stripTypeScriptTypes(plansTs))}`);
let passed = 0;
const t = (name, fn) => { try { fn(); passed++; } catch (e) { console.error(`FAIL ${name}`); throw e; } };

const PAID = ['creator', 'pro', 'business'];
const out = { trialDays: 14, yearly: false, signedIn: false };

t('every paid plan in plans.ts makes a card with its own numbers', () => {
  for (const id of PAID) {
    const p = PLANS[id];
    const c = cardOf(p, out);
    assert.equal(c.price, `$${p.price}`);
    const text = c.features.join(' | ');
    assert.ok(text.includes(`${p.streamHours} live hour`), `${p.id} live hours`);
    assert.ok(text.includes(`${p.aiHours} recording hour`), `${p.id} recording hours`);
    assert.ok(text.includes(`${storageText(p.storageGb)} storage`), `${p.id} storage`);
    assert.ok(text.includes(`at ${p.maxFps} fps`), `${p.id} fps`);
    assert.ok(text.includes('No Made with Cue mark'), `${p.id}: paying removes the mark`);
    assert.equal(text.includes('Autopilot'), p.autopilot, `${p.id} autopilot`);
    assert.equal(text.includes('Webinars'), p.webinars, `${p.id} webinars`);
    assert.equal(text.includes('Large meetings'), p.largeMeetings, `${p.id} large meetings`);
    assert.ok(text.includes(`up to ${p.meetingMaxParticipants} people`), `${p.id} meeting size from plans.ts`);
    assert.ok(!/AI hour|streaming hour/.test(text), 'the old labels are gone');
  }
});

t('yearly shows the per-month yearly price from plans.ts', () => {
  for (const id of PAID) {
    const p = PLANS[id];
    const c = cardOf(p, { ...out, yearly: true });
    assert.equal(c.price, `$${p.yearlyMonthly}`);
    assert.ok(c.note.includes(`$${p.price} billed monthly`));
  }
});

t('a signed-out visitor starts the trial; in the app the button chooses the plan', () => {
  assert.equal(cardOf(PLANS.pro, out).cta, 'Start 14-day free trial');
  assert.equal(cardOf(PLANS.pro, { ...out, trialDays: 0 }).cta, 'Choose Pro');
  const inApp = cardOf(PLANS.pro, { ...out, signedIn: true });
  assert.equal(inApp.cta, 'Choose Pro');
  assert.equal(inApp.href, '/dashboard/settings?s=plan');
});

t('the trial sentence comes from the trial plan', () => {
  const s = trialSummary(PLANS.trial, 14);
  assert.ok(s.startsWith('14 days of everything, no card needed'));
  assert.ok(s.includes(`${PLANS.trial.streamHours} live hours`) && s.includes(`${PLANS.trial.aiHours} recording hours`));
  assert.equal(trialSummary(PLANS.trial, 0), null);
  assert.equal(trialSummary(null, 14), null);
});

t('the pricing page has no hard-coded prices and no claims for features that are not built', () => {
  const page = fs.readFileSync(path.join(here, '../../../components/tape/PricingPage.tsx'), 'utf8');
  assert.ok(!/\$\d/.test(page.replace(/\$\{[^}]*\}/g, '')), 'no dollar amounts written into the page');
  for (const claim of [/real-time translation/i, /watermark/i, /2 months free/i, /30-day refund/i, /14-day/i, /\b14 days\b/, /Enterprise/, /free plan/i, /Start free\b(?! trial)/, /on Free\b/, /Free forever/i]) assert.ok(!claim.test(page), `claim removed: ${claim}`);
  const meta = fs.readFileSync(path.join(here, '../../../app/pricing/page.tsx'), 'utf8');
  assert.ok(!/\$\d/.test(meta), 'no prices in the page description');
});

t('the landing has no prices, no invented proof and no claims for features that are not built', () => {
  const dir = path.join(here, '../../../components/tape');
  const files = ['TapeLanding.tsx', 'LandingPromises.tsx', 'landing-proof.ts', 'StudioSection.tsx', 'LiveSections.tsx', 'AiSections.tsx', 'MoreSection.tsx', 'SiteChrome.tsx', 'BroadcastScene.tsx', 'ClipSequence.tsx', 'AiPass.tsx', 'PostCalendar.tsx', 'EditBay.tsx'];
  const meta = fs.readFileSync(path.join(here, '../../../app/page.tsx'), 'utf8');
  for (const f of files) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8').replace(/\$\{[^}]*\}/g, '');
    assert.ok(!/\$\d/.test(src), `${f}: prices come from GET /api/billing/plans, on /pricing only`);
    // Not built (scope audit 2026-12-10): clipping during a live stream with phone approval, best-time posting,
    // translated clip captions; and no made-up social proof.
    for (const claim of [/while you'?re still live/i, /when your audience is around/i, /every clip, in every language/i, /\b\d[\d,.]*k?\+? (creators|users|customers)\b/i, /trusted by/i, /★|stars? rating/i, /watermark/i]) {
      assert.ok(!claim.test(src), `${f}: claim removed: ${claim}`);
    }
  }
  assert.ok(!/\$\d/.test(meta), 'no prices in the landing description');
  const proof = fs.readFileSync(path.join(dir, 'landing-proof.ts'), 'utf8');
  assert.ok(/Owner to add/.test(proof), 'the proof slot says who fills it');
});

console.log(`${passed} passed`);
