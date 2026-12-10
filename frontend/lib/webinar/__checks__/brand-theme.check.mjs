// Branded webinar pages: contrast maths, the page colours per theme, the warnings, and the fonts link.
//   run (from frontend/):  node --experimental-strip-types --no-warnings lib/webinar/__checks__/brand-theme.check.mjs
import assert from 'node:assert/strict';
import { contrast, CUE_LOOK, fontsHref, fontStack, inkOn, mix, pageColors } from '../brandTheme.ts';

let passed = 0;
const t = (name, fn) => { try { fn(); passed++; } catch (e) { console.error(`FAIL ${name}`); throw e; } };

t('black on white is 21:1', () => assert.equal(Math.round(contrast('#000000', '#FFFFFF')), 21));
t('contrast is symmetric', () => assert.equal(contrast('#123456', '#FEDCBA'), contrast('#FEDCBA', '#123456')));
t('lime takes black text', () => assert.equal(inkOn('#C7F000'), '#000000'));
t('navy takes white text', () => assert.equal(inkOn('#0B1F4D'), '#FFFFFF'));
t('mix halfway', () => assert.equal(mix('#000000', '#FFFFFF', 0.5), '#808080'));
t('Cue look on light has no warning but the lime edge note', () => {
  const c = pageColors(CUE_LOOK, 'light');
  assert.equal(c.bg, '#FFFFFF');
  assert.equal(c.onAccent, '#000000');
  assert.ok(c.warnings.every((w) => /close to the page colour/.test(w)));
});
t('a dark brand theme uses its own colours', () => {
  const c = pageColors({ ...CUE_LOOK, background: '#101820', text: '#F2F2F2', accent: '#FF6A13' }, 'brand');
  assert.equal(c.bg, '#101820');
  assert.equal(c.text, '#F2F2F2');
  assert.equal(c.warnings.length, 0);
});
t('unreadable brand text switches to black or white with a warning', () => {
  const c = pageColors({ ...CUE_LOOK, background: '#777777', text: '#888888' }, 'brand');
  assert.ok(contrast(c.text, c.bg) >= 4.5);
  assert.match(c.warnings[0], /too close to read/);
});
t('button text always reads on any accent', () => {
  for (const accent of ['#777777', '#7F7F7F', '#FF0000', '#00FF00', '#0000FF', '#C7F000']) {
    const c = pageColors({ ...CUE_LOOK, accent }, 'light');
    assert.ok(contrast(c.accent, c.onAccent) >= 4.5, accent);
  }
});
t('a pale accent on a white page warns', () => {
  assert.ok(pageColors({ ...CUE_LOOK, accent: '#FFF5CC' }, 'light').warnings.some((w) => /close to the page colour/.test(w)));
});
t('bad colours fall back', () => {
  const c = pageColors({ ...CUE_LOOK, accent: 'red;background:url(x)', background: 'nope' }, 'brand');
  assert.equal(c.accent, '#C7F000');
  assert.equal(c.bg, '#FFFFFF');
});
t('fonts link only for known fonts, once each', () => {
  assert.equal(fontsHref({ heading: 'Playfair Display', body: 'Inter' }), 'https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400;600&family=Inter:wght@400;600&display=swap');
  assert.equal(fontsHref({ heading: 'Comic"Sans', body: 'x' }), null);
  assert.equal(fontStack('Evil}'), 'system-ui, sans-serif');
});

console.log(`brand-theme: ${passed} passed`);
