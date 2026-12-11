// Workspace brand kits on the page (collab-brand-kit): uploaded fonts as @font-face rules only for
// Cue's own font files, family names that cannot break out of the rule, the dark logo on a dark
// webinar page, and uploaded families allowed in the page's font stack.
//   run (from frontend/):  node --experimental-strip-types --no-warnings lib/stage/__checks__/brand-kit.check.mjs
import assert from 'node:assert/strict';
import { fontFacesCss } from '../brand.ts';
import { fontStack, logoFor } from '../../webinar/brandTheme.ts';

let passed = 0;
const t = (name, fn) => { try { fn(); passed++; } catch (e) { console.error(`FAIL ${name}`); throw e; } };
const URL = '/api/setups/assets/f-0b8f2c1e-1111-4222-8333-944455556666.woff2';

t('an uploaded font becomes one @font-face rule', () => {
  const css = fontFacesCss({ fontFiles: [{ family: 'Acme Sans', url: URL }] }, (s) => `https://api.test${s}`);
  assert.equal(css, `@font-face{font-family:"Acme Sans";src:url("https://api.test${URL}");font-display:swap;}`);
});
t('a font from anywhere else is ignored', () => assert.equal(fontFacesCss({ fontFiles: [{ family: 'X', url: 'https://evil.test/x.woff2' }] }), ''));
t('quotes and angle brackets cannot break out', () => {
  const css = fontFacesCss({ fontFiles: [{ family: 'A"}</style><script>', url: URL }] });
  assert.ok(!css.includes('"}') && !css.includes('<'));
});
t('no kit, no rules', () => assert.equal(fontFacesCss(null), ''));
t('dark page shows the dark logo', () => assert.equal(logoFor({ logo: 'light.png', logoDark: 'dark.png' }, '#101010'), 'dark.png'));
t('light page shows the main logo', () => assert.equal(logoFor({ logo: 'light.png', logoDark: 'dark.png' }, '#FFFFFF'), 'light.png'));
t('no dark logo: the main one everywhere', () => assert.equal(logoFor({ logo: 'light.png' }, '#101010'), 'light.png'));
t('an uploaded family is allowed in the stack', () => assert.equal(fontStack('Acme Sans', ['Acme Sans']), "'Acme Sans', system-ui, sans-serif"));
t('an unknown family falls back', () => assert.equal(fontStack('Acme Sans'), 'system-ui, sans-serif'));

console.log(`brand-kit: ${passed} passed`);
