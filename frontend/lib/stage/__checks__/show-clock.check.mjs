// Run: node --experimental-strip-types lib/stage/__checks__/show-clock.check.mjs
// The shared show clock (lib/stage/showClock.ts): countdown, clock and timer widgets get the
// same clock offset and the timer's anchors from applyShow, so a studio whose clock is off and
// the stream renderer (offset 0) read the same time; elapsed time matches the backend's rule.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const { applyShow } = await import('../show.ts');
const { newLayer } = await import('../scene.ts');
const { clockFace, clockOfProps, elapsedMs, readShowClock, showNow } = await import('../showClock.ts');
let fail = 0;
const t = (n, ok, x = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + n + (x ? '  ' + x : '')); };

const T = 1_000_000_000;
const widget = (id, props) => ({ ...newLayer('widget'), id, props: { ...newLayer('widget').props, ...props } });
const scene = { id: 's1', name: 'Live', layers: [widget('timer', { kind: 'timer', from: 'live' }), widget('take', { kind: 'timer', from: 'take' }), widget('clock', { kind: 'clock' }), widget('cd', { kind: 'countdown', until: T + 60_000 }), widget('goal', { kind: 'goal' })] };
const clock = { liveAt: T - 90_000, take: { startedAt: T - 40_000, pausedMs: 5000, pausedAt: null } };
const show = { rev: 1, clean: false, countdown: { phase: 'idle', durationMs: 300000, endsAt: null, remainingMs: 300000 }, goal: { on: false, label: '', current: 0, target: 1 }, ticker: { on: false, text: '' }, lowerThird: null, lastMoment: '', clock };

// The studio's browser is 7 s ahead of the server; the stream renderer is on the server's clock.
const studio = applyShow(scene, show, { now: T + 7000, offset: -7000, moment: null });
const egress = applyShow(scene, show, { now: T, offset: 0, moment: null });
const at = (s, id) => s.layers.find((l) => l.id === id).props;

for (const id of ['timer', 'take', 'clock', 'cd']) {
  t(`${id}: the same server time in the studio and on the stream`, showNow(at(studio, id), T + 7000) === T && showNow(at(egress, id), T) === T);
}
t('a goal is not a timed widget', !('clockOffset' in at(studio, 'goal')));
t('timer since live: 1:30 in both', clockFace(elapsedMs(clockOfProps(at(studio, 'timer')), 'live', showNow(at(studio, 'timer'), T + 7000)), true) === '01:30'
  && clockFace(elapsedMs(clockOfProps(at(egress, 'timer')), 'live', T), true) === '01:30');
t('timer since the take: pauses left out', elapsedMs(clockOfProps(at(egress, 'take')), 'take', T) === 35_000);
t('countdown left: the same on both', at(studio, 'cd').until - showNow(at(studio, 'cd'), T + 7000) === 60_000 && at(egress, 'cd').until - T === 60_000);

const pausedClock = readShowClock({ liveAt: null, take: { startedAt: T, pausedMs: 0, pausedAt: T + 20_000 } });
t('a paused take holds', elapsedMs(pausedClock, 'take', T + 99_000) === 20_000);
t('not live: no elapsed time (the face shows 00:00)', elapsedMs(pausedClock, 'live', T) === null && clockFace(0, true) === '00:00');
t('readShowClock rejects junk', readShowClock(null) === null && readShowClock({ liveAt: 'x', take: 5 }).liveAt === null && readShowClock({ take: { startedAt: -1 } }).take === null);
t('faces: m:ss, then h:mm:ss; a timer floors, a countdown ceils', clockFace(59_400, true) === '00:59' && clockFace(59_400) === '01:00' && clockFace(3_725_000, true) === '1:02:05');
t('no show: the scene is left as is', applyShow(scene, null, { now: T, offset: 0, moment: null }) === scene);

if (fail) { console.log(`${fail} failed`); process.exit(1); }
console.log('show-clock: all passed');
