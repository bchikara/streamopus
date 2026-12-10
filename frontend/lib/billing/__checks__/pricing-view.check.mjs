// The pricing page's cards come from backend config/plans.ts and nothing else (lib/billing/pricingView.ts),
// and the page makes no claim for a feature Cue does not have.
//   run (from frontend/):  node --experimental-strip-types --no-warnings lib/billing/__checks__/pricing-view.check.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cardOf, storageText } from '../pricingView.ts';
import { stripTypeScriptTypes } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
// backend/src/config/plans.ts itself (the backend is CommonJS, so it is read and loaded as a module here).
const plansTs = fs.readFileSync(path.resolve(here, '../../../../backend/src/config/plans.ts'), 'utf8');
const { PLANS } = await import(`data:text/javascript,${encodeURIComponent(stripTypeScriptTypes(plansTs))}`);
let passed = 0;
const t = (name, fn) => { try { fn(); passed++; } catch (e) { console.error(`FAIL ${name}`); throw e; } };

t('every plan in plans.ts makes a card with its own numbers', () => {
  for (const p of Object.values(PLANS)) {
    const c = cardOf(p, 0, false);
    assert.equal(c.price, `$${p.price}`);
    const text = c.features.join(' | ');
    assert.ok(text.includes(`${p.aiHours} AI hour`), `${p.id} AI hours`);
    assert.ok(text.includes(`${p.streamHours} streaming hour`), `${p.id} streaming`);
    assert.ok(text.includes(`${storageText(p.storageGb)} storage`), `${p.id} storage`);
    assert.ok(text.includes(`at ${p.maxFps} fps`), `${p.id} fps`);
  }
});

t('a trial is promised only when the server has one', () => {
  assert.equal(cardOf(PLANS.pro, 0, false).cta, 'Choose Pro');
  assert.equal(cardOf(PLANS.pro, 14, false).cta, 'Start 14-day trial');
  assert.equal(cardOf(PLANS.free, 14, false).cta, 'Start free');
});

t('no invented yearly discount', () => {
  assert.ok(!/months free/i.test(cardOf(PLANS.creator, 0, true).note));
});

t('the pricing page has no hard-coded prices and no claims for features that are not built', () => {
  const page = fs.readFileSync(path.join(here, '../../../components/tape/PricingPage.tsx'), 'utf8');
  assert.ok(!/\$\d/.test(page.replace(/\$\{[^}]*\}/g, '')), 'no dollar amounts written into the page');
  for (const claim of [/real-time translation/i, /watermark/i, /2 months free/i, /30-day refund/i, /14-day/i, /Enterprise/]) assert.ok(!claim.test(page), `claim removed: ${claim}`);
  const meta = fs.readFileSync(path.join(here, '../../../app/pricing/page.tsx'), 'utf8');
  assert.ok(!/\$\d/.test(meta), 'no prices in the page description');
});

console.log(`${passed} passed`);
