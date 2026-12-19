// Run: node --experimental-strip-types lib/audio/__checks__/fades.check.mjs
// Music bed fades (lib/audio/fades.ts): 2 s, equal-power (sine in, cosine out), ends exactly at 0 and 1, a fade out
// starts from the current level, and the Web Audio curve matches the gain-at-time rule.
const F = await import('../fades.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;

t('fades last 2 s', F.FADE_MS === 2000);
t('fade in starts silent and ends at full', F.fadeGainAt(0, 2000, 'in') === 0 && F.fadeGainAt(2000, 2000, 'in') === 1);
t('fade out starts at full and ends silent', F.fadeGainAt(0, 2000, 'out') === 1 && F.fadeGainAt(2000, 2000, 'out') === 0);
t('equal power: in and out sum to constant power at every point', [0, 250, 500, 1000, 1500, 1999].every((ms) => near(F.fadeGainAt(ms, 2000, 'in') ** 2 + F.fadeGainAt(ms, 2000, 'out') ** 2, 1)));
t('half way is -3 dB, not -6 dB', near(20 * Math.log10(F.fadeGainAt(1000, 2000, 'in')), -3.0103, 1e-3));
t('fade in rises at every step, fade out falls', [...Array(21).keys()].every((i) => i === 0 || (F.fadeGainAt(i * 100, 2000, 'in') > F.fadeGainAt((i - 1) * 100, 2000, 'in') && F.fadeGainAt(i * 100, 2000, 'out') < F.fadeGainAt((i - 1) * 100, 2000, 'out'))));
t('before the start and after the end it holds', F.fadeGainAt(-50, 2000, 'in') === 0 && F.fadeGainAt(5000, 2000, 'in') === 1 && F.fadeGainAt(5000, 2000, 'out') === 0);
t('a zero-length fade is a cut', F.fadeGainAt(0, 0, 'in') === 1 && F.fadeGainAt(0, 0, 'out') === 0);

const up = F.fadeCurve('in');
const down = F.fadeCurve('out');
t('curves have 64 points from 0 to 1 and back', up.length === 64 && up[0] === 0 && up[63] === 1 && down[0] === 1 && down[63] === 0);
t('curve points follow the gain rule', [0, 10, 31, 50, 63].every((i) => near(up[i], F.fadeGainAt(i / 63, 1, 'in')) && near(down[i], F.fadeGainAt(i / 63, 1, 'out'))));
const fromHalf = F.fadeCurve('out', 0.5);
t('fade out from a half-done fade in starts at its level (no jump)', near(fromHalf[0], 0.5) && fromHalf[63] === 0 && fromHalf.every((x) => x <= 0.5 + 1e-7));
const resume = F.fadeCurve('in', 0.4);
t('fade in from a level carries on up from it', near(resume[0], 0.4) && near(resume[63], 1));
t('at least two points', F.fadeCurve('in', 0, 1).length === 2);

if (fail) { console.log(`\n${fail} check(s) failed`); process.exit(1); }
console.log('\nall fade checks passed');
