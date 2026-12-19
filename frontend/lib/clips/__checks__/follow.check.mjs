// Run: node --experimental-strip-types lib/clips/__checks__/follow.check.mjs
// The review's Follow the speaker curve (lib/clips/follow.ts): the same smoothstep the renderer
// writes, with the numbers the backend check (utils/__checks__/clip-follow.check.ts) uses; and the
// longer clip limits of the platform twin.
const F = await import('../follow.ts');
const P = await import('../platformFormats.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const near = (a, b, e = 1e-3) => Math.abs(a - b) <= e;

const curve = [[1, 0.2], [2, 0.8]];
t('held before the first key', F.biasAt(curve, 0) === 0.2);
t('held after the last key', F.biasAt(curve, 3) === 0.8);
t('half way at the middle', near(F.biasAt(curve, 1.5), 0.5));
t('eases in', F.biasAt(curve, 1.1) < 0.24, String(F.biasAt(curve, 1.1)));
t('eases out', F.biasAt(curve, 1.9) > 0.76, String(F.biasAt(curve, 1.9)));
t('no keys: the fixed crop', F.biasAt([], 4, 0.3) === 0.3);
t('moves inside a span with a glide', F.movesWithin(curve, 0, 3));
t('still before the glide', !F.movesWithin(curve, 0, 0.9));
t('one key never moves', !F.movesWithin([[0, 0.4]], 0, 9));

t('default vertical apps keep 3 min', P.clipMaxSec(P.DEFAULT_TARGETS) === 180);
t('YouTube alone: 10 min', P.clipMaxSec([{ platform: 'youtube', aspect: '16:9' }]) === 600);
t('TikTok and LinkedIn: 10 min', P.clipMaxSec([{ platform: 'tiktok', aspect: '9:16' }, { platform: 'linkedin', aspect: '1:1' }]) === 600);
t('with Reels: 3 min', P.clipMaxSec([{ platform: 'tiktok', aspect: '9:16' }, { platform: 'reels', aspect: '9:16' }]) === 180);
t('follow shapes are the narrow ones', P.FOLLOW_ASPECTS.join() === '9:16,1:1,4:5');

console.log(fail ? `\n${fail} FAILED` : '\nall ok');
process.exit(fail ? 1 : 0);
