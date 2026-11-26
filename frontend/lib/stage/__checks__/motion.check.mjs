// Run: node --experimental-strip-types lib/stage/__checks__/motion.check.mjs
// Animated in and out for stream graphics (lib/stage/motion.ts) and how the live show times them
// (lib/stage/show.ts): progress at a time from shown-at, length and delay, in versus out, a graphic
// hidden part way in, scene switches and the Show panel's layer switch.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const { OUT_GRACE_MS, motionAt, motionBusy, motionEnds, motionFrame, readMotion, motionTimes } = await import('../motion.ts');
const { applyShow, nextChange } = await import('../show.ts');
const { newLayer } = await import('../scene.ts');
let fail = 0;
const t = (n, ok, x = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + n + (x ? '  ' + x : '')); };
const near = (a, b) => Math.abs(a - b) < 1e-9;

const m = { in: 'slideLeft', out: 'fade', ms: 500, delay: 200 };
const S = 10_000;
t('waiting during the delay', motionAt(m, S, null, S + 100).phase === 'waiting' && motionAt(m, S, null, S + 100).amount === 0);
t('in starts after the delay', motionAt(m, S, null, S + 200).phase === 'in' && motionAt(m, S, null, S + 200).p === 0);
t('half way in at delay + ms/2', near(motionAt(m, S, null, S + 450).p, 0.5) && motionAt(m, S, null, S + 450).style === 'slideLeft');
t('fully shown at delay + ms', motionAt(m, S, null, S + 700).phase === 'shown' && motionAt(m, S, null, S + 700).amount === 1);
t('before shown-at is waiting too', motionAt(m, S, null, S - 1000).phase === 'waiting');
const H = 20_000;
t('still shown until hidden + delay', motionAt(m, S, H, H + 199).phase === 'shown');
t('out uses the out style', motionAt(m, S, H, H + 200).phase === 'out' && motionAt(m, S, H, H + 200).style === 'fade');
t('out progress is linear', near(motionAt(m, S, H, H + 325).p, 0.25) && near(motionAt(m, S, H, H + 325).amount, 0.75));
t('gone after delay + ms', motionAt(m, S, H, H + 700).phase === 'gone' && motionAt(m, S, H, H + 700).amount === 0);
t('hidden part way in leaves from where it was', motionAt(m, S, S + 300, S + 550).amount <= motionAt(m, S, null, S + 550).amount);
t('out style none cuts at once', motionAt({ ...m, out: 'none' }, S, H, H + 200).phase === 'gone');
t('unknown shown-at draws fully on (late joiner)', motionAt(m, null, null, 5).phase === 'shown');
t('in style none: on at once', motionAt({ ...m, in: 'none' }, S, null, S).phase === 'shown');
t('ends at hidden + delay + ms', motionEnds(m, S, H) === H + 700 && motionEnds(m, S, null) === S + 700);
t('busy only while moving', motionBusy(m, S, null, S + 300) && !motionBusy(m, S, null, S + 800));
t('same input, same answer (preview equals stream)', JSON.stringify(motionAt(m, S, H, H + 333)) === JSON.stringify(motionAt(m, S, H, H + 333)));

// Frames
const f = (state, text = false) => motionFrame(state, text);
t('slide starts off to the left', f(motionAt(m, S, null, S + 200)).transform === 'translateX(-100.00%)');
t('slide ends in place', f(motionAt(m, S, null, S + 700)).transform === undefined && f(motionAt(m, S, null, S + 700)).opacity === 1);
t('fade out halves opacity in the middle-ish', f(motionAt(m, S, H, H + 450)).opacity > 0 && f(motionAt(m, S, H, H + 450)).opacity < 1);
t('wipe clips from the right', f(motionAt({ ...m, in: 'wipe' }, S, null, S + 450)).clipPath?.startsWith('inset(0 '));
t('pop scales', /scale\(/.test(f(motionAt({ ...m, in: 'pop' }, S, null, S + 300)).transform ?? ''));
t('typewriter reveals text', near(f(motionAt({ ...m, in: 'type' }, S, null, S + 450), true).reveal, 0.5));
t('typewriter on a picture falls back to a wipe', f(motionAt({ ...m, in: 'type' }, S, null, S + 450), false).clipPath !== undefined);
t('gone draws nothing', f(motionAt(m, S, H, H + 900)).opacity === 0);

// Reading props
t('no motion props, no animation', readMotion({}) === null && readMotion({ motionIn: 'none', motionOut: 'none' }) === null);
t('values clamped', readMotion({ motionIn: 'fade', motionMs: 99999, motionDelay: -5 }).ms === 3000 && readMotion({ motionIn: 'fade', motionDelay: -5 }).delay === 0);
t('unknown style ignored', readMotion({ motionIn: 'spin' }) === null);
t('runtime times read', motionTimes({ motionShownAt: 5, motionHiddenAt: 0 }).shownAt === 5 && motionTimes({ motionHiddenAt: 0 }).hiddenAt === null);

// Show integration: scene switch and the Show panel's layer switch, with the client clock 2 s behind.
const off = 2000;
const logo = { ...newLayer('image'), id: 'logo', props: { src: 'a.png', fit: 'contain', motionIn: 'pop', motionOut: 'fade', motionMs: 400, motionDelay: 0 } };
const plainText = { ...newLayer('text'), id: 'txt' };
const scene = { id: 's1', name: 'Live', layers: [logo, plainText] };
const base = { rev: 1, clean: false, countdown: { phase: 'idle', durationMs: 60000, endsAt: null, remainingMs: 60000 }, goal: { on: false, label: 'Goal', current: 0, target: 100 }, ticker: { on: false, text: '' }, lowerThird: null, lastMoment: '' };
const L = 50_000;
const withScene = { ...base, scene: { id: 's1', at: L + off } };
const a1 = applyShow(scene, withScene, { now: L + 10, offset: off, moment: null });
t('scene switch: animated layer comes in from the switch time (local clock)', a1.layers.find((l) => l.id === 'logo').props.motionShownAt === L);
t('a layer without animation is left alone', a1.layers.find((l) => l.id === 'txt') === plainText);
t('another scene id does not animate', applyShow(scene, { ...base, scene: { id: 'other', at: L } }, { now: L, offset: 0, moment: null }).layers[0] === logo);
const hidden = { ...withScene, layers: { logo: { on: false, at: L + off + 3000 } } };
const a2 = applyShow(scene, hidden, { now: L + 3100, offset: off, moment: null }).layers.find((l) => l.id === 'logo');
t('Show panel hide: still drawn, playing out', a2.visible && a2.props.motionHiddenAt === L + 3000);
t('Show panel hide: gone after the out window', applyShow(scene, hidden, { now: L + 3000 + OUT_GRACE_MS, offset: off, moment: null }).layers.find((l) => l.id === 'logo').visible === false);
t('redraw scheduled when it is over', nextChange(hidden, off, null, L + 3100) === L + 3000 + OUT_GRACE_MS);
const hiddenInScene = { ...logo, visible: false };
const shown = { ...base, scene: { id: 's1', at: L }, layers: { logo: { on: true, at: L + 9000 } } };
const a3 = applyShow({ ...scene, layers: [hiddenInScene] }, shown, { now: L + 9100, offset: 0, moment: null }).layers[0];
t('Show panel show: a hidden layer comes on, in from the switch time', a3.visible && a3.props.motionShownAt === L + 9000);
t('clean feed wins over animations', applyShow(scene, { ...withScene, clean: true }, { now: L, offset: 0, moment: null }).layers[0].visible === false);

// Fired lower third: slides in from when it was fired, plays out at its auto-hide time.
const lt = { ...base, lowerThird: { id: 'a', title: 'Ada', subtitle: '', seconds: 8, until: L + 8000, on: true, shownAt: L } };
const ltl = applyShow({ id: 'p', name: 'P', layers: [] }, lt, { now: L + 100, offset: 0, moment: null }).layers[0];
t('fired lower third slides in from its fire time', ltl.props.motionIn === 'slideLeft' && ltl.props.motionShownAt === L && ltl.props.motionHiddenAt === L + 8000);
const styled = { ...newLayer('widget'), id: 'lt', visible: false, props: { ...newLayer('widget').props, kind: 'lowerThird', motionIn: 'wipe', motionOut: 'wipe', motionMs: 300 } };
t('the scene lower third sets the fired one\'s style', applyShow({ id: 'p', name: 'P', layers: [styled] }, lt, { now: L, offset: 0, moment: null }).layers.find((l) => l.id === 'show-lt-a').props.motionIn === 'wipe');
const ltOff = { ...base, lowerThird: { ...lt.lowerThird, on: false, until: null, hiddenAt: L + 2000 } };
t('taken down by hand plays out from then', applyShow({ id: 'p', name: 'P', layers: [] }, ltOff, { now: L + 2100, offset: 0, moment: null }).layers[0]?.props.motionHiddenAt === L + 2000);
const tick = { ...base, ticker: { on: false, text: 'Bye', at: L } };
t('ticker taken off slides out', applyShow({ id: 'p', name: 'P', layers: [] }, tick, { now: L + 100, offset: 0, moment: null }).layers[0]?.props.motionHiddenAt === L);

if (fail) { console.log(`\n${fail} failed`); process.exit(1); }
console.log('\nall motion checks passed');
