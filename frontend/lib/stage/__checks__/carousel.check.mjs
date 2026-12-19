// Run: node --experimental-strip-types lib/stage/__checks__/carousel.check.mjs
// The media carousel (lib/stage/carousel.ts): which item shows at a time, counted from when the
// layer came on, the transition window, the next redraw time, and which items play as videos.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const { carouselAt, carouselNext, isVideoSrc, readTransition, transitionMs } = await import('../carousel.ts');
let fail = 0;
const t = (n, ok, x = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + n + (x ? '  ' + x : '')); };

const E = 100_000;
t('first item at the start', carouselAt(3, 5, E, E).index === 0);
t('second item after one interval', carouselAt(3, 5, E + 5000, E).index === 1 && carouselAt(3, 5, E + 9999, E).index === 1);
t('wraps around', carouselAt(3, 5, E + 15_000, E).index === 0 && carouselAt(3, 5, E + 20_000, E).index === 1);
t('before the epoch counts as the start', carouselAt(3, 5, E - 999, E).index === 0);
t('slot keeps counting past a wrap', carouselAt(3, 5, E + 16_000, E).slot === 3);
t('one item never moves', carouselAt(1, 5, E + 99_000, E).index === 0 && carouselAt(1, 5, E + 99_000, E, 'fade').prev === null);
t('no items is safe', carouselAt(0, 5, E, E).index === 0);
t('same time, same item (preview equals stream)', JSON.stringify(carouselAt(7, 3, E + 12_345, E, 'slide')) === JSON.stringify(carouselAt(7, 3, E + 12_345, E, 'slide')));

t('cut has no transition', carouselAt(3, 5, E + 5000, E, 'cut').prev === null && transitionMs(5, 'cut') === 0);
t('transition is at most 0.8 s', transitionMs(10, 'fade') === 800 && Math.round(transitionMs(1.5, 'fade')) === 500);
const mid = carouselAt(3, 5, E + 5400, E, 'fade');
t('half way through a crossfade', mid.index === 1 && mid.prev === 0 && Math.abs(mid.p - 0.5) < 1e-9, JSON.stringify(mid));
t('settled after the transition', carouselAt(3, 5, E + 5800, E, 'fade').prev === null && carouselAt(3, 5, E + 5800, E, 'fade').p === 1);
t('the very first item does not transition in', carouselAt(3, 5, E + 100, E, 'slide').prev === null);
t('previous wraps too', carouselAt(3, 5, E + 15_100, E, 'wipe').prev === 2);

t('next redraw: end of a running transition', carouselNext(3, 5, E + 5100, E, 'fade') === E + 5800);
t('next redraw: start of the next item', carouselNext(3, 5, E + 6000, E, 'fade') === E + 10_000 && carouselNext(3, 5, E + 1000, E, 'cut') === E + 5000);

t('videos recognised by extension', isVideoSrc('/api/setups/assets/a.mp4') && isVideoSrc('x.WEBM') && isVideoSrc('/a.mov?sig=1') && !isVideoSrc('/a.png') && !isVideoSrc('mp4.jpg'));
t('unknown transition is a cut', readTransition('spin') === 'cut' && readTransition('slide') === 'slide');

if (fail) { console.log(`\n${fail} failed`); process.exit(1); }
console.log('\nall carousel checks passed');
