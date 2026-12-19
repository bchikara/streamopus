// Run: node --experimental-strip-types lib/stage/__checks__/show.check.mjs
// The live show drawn over the on-air scene (lib/stage/show.ts) and the Show panel's key map
// (components/studio/show/useShowKeys.ts): countdown with a client clock offset, lower third auto-hide,
// moments from data messages, clean feed, the saved scene left untouched, and keys that do not clash.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const { applyShow, clockOffset, countdownLeft, isOverlay, lowerThirdVisible, nextChange, readCue, readShow } = await import('../show.ts');
const { newLayer } = await import('../scene.ts');
const { showKeyAction } = await import('../../../components/studio/show/useShowKeys.ts');
let fail = 0;
const t = (n, ok, x = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + n + (x ? '  ' + x : '')); };

const base = { rev: 1, clean: false, countdown: { phase: 'idle', durationMs: 300000, endsAt: null, remainingMs: 300000 }, goal: { on: false, label: 'Goal', current: 0, target: 100 }, ticker: { on: false, text: '' }, lowerThird: null, lastMoment: '' };
const bg = { ...newLayer('image'), id: 'bg', x: 0, y: 0, w: 100, h: 100, props: { src: 'bg.png', fit: 'cover' } };
const logo = { ...newLayer('image'), id: 'logo', props: { src: 'logo.png', fit: 'contain' } };
const grid = { ...newLayer('grid'), id: 'grid' };
const cam = { ...newLayer('camera'), id: 'cam' };
const cd = { ...newLayer('widget'), id: 'cd', props: { ...newLayer('widget').props, kind: 'countdown', until: 123 } };
const text = { ...newLayer('text'), id: 'txt' };
const music = { ...newLayer('video'), id: 'music', props: { src: 'a.mp3', sound: true } };
const scene = { id: 's1', name: 'Live', layers: [bg, grid, cam, logo, cd, text, music] };
const frozen = JSON.stringify(scene);

t('no show leaves the scene as is', applyShow(scene, null, { now: 0, offset: 0, moment: null }) === scene);
t('readShow rejects junk', readShow(null) === null && readShow({ countdown: 1 }) === null && readShow(base) !== null);

// Countdown with the client's clock 7 s ahead of the server.
const T = 1_000_000, offset = clockOffset(T, T + 7000);
t('offset is server minus local', offset === -7000);
const running = { ...base, countdown: { phase: 'running', durationMs: 120000, endsAt: T + 120000, remainingMs: 120000 } };
const out = applyShow(scene, running, { now: T + 7000, offset, moment: null });
const ow = out.layers.find((l) => l.id === 'cd');
// The end stays in server time and the widget reads the show clock (lib/stage/showClock.ts): local + clockOffset.
t('scene countdown follows the show on the show clock', ow.props.until === T + 120000 && ow.props.clockOffset === -7000 && ow.props.paused === -1, String(ow.props.until));
t('no extra countdown when the scene has one', !out.layers.some((l) => l.id === 'show-countdown'));
t('time left is the same on both clocks', countdownLeft(running.countdown, (T + 37000) + offset) === 90000);
const paused = { ...base, countdown: { phase: 'paused', durationMs: 120000, endsAt: null, remainingMs: 65000 } };
t('paused shows a fixed time', applyShow(scene, paused, { now: T, offset: 0, moment: null }).layers.find((l) => l.id === 'cd').props.paused === 65000);
const plain = { id: 's2', name: 'Plain', layers: [grid] };
t('a scene without a countdown gets one while it runs', applyShow(plain, running, { now: T, offset: 0, moment: null }).layers.some((l) => l.id === 'show-countdown'));
t('idle countdown adds nothing', applyShow(plain, base, { now: T, offset: 0, moment: null }).layers.length === 1);

// Goal and ticker
const gt = { ...base, goal: { on: true, label: 'Subs', current: 12, target: 50 }, ticker: { on: true, text: 'Next: Q&A' } };
const g = applyShow(plain, gt, { now: T, offset: 0, moment: null });
t('goal and ticker drawn when on', g.layers.some((l) => l.id === 'show-goal' && l.props.current === 12 && l.props.title === 'Subs') && g.layers.some((l) => l.id === 'show-ticker' && l.props.text === 'Next: Q&A'));

// Lower third auto-hide (server time, corrected by offset)
const lt = { ...base, lowerThird: { id: 'a1', title: 'Ada', subtitle: 'Guest', seconds: 8, until: T + 8000, on: true } };
const at = (localNow, off = 0) => applyShow(plain, lt, { now: localNow, offset: off, moment: null }).layers.some((l) => l.id === 'show-lt-a1');
t('lower third on air before its time', at(T + 7999));
t('lower third plays out from its time', applyShow(plain, lt, { now: T + 8000, offset: 0, moment: null }).layers.find((l) => l.id === 'show-lt-a1')?.props.motionHiddenAt === T + 8000);
t('lower third gone once its out animation is over', !at(T + 8000 + 5000));
t('client clock ahead still hides on time', applyShow(plain, lt, { now: T + 7000 + 100, offset: -7000, moment: null }).layers.find((l) => l.id === 'show-lt-a1')?.props.motionHiddenAt === T + 7000 + 8000 && !at(T + 7000 + 8000 + 5000, -7000));
t('hidden lower third not drawn', !lowerThirdVisible({ ...lt, lowerThird: { ...lt.lowerThird, on: false } }, T));
t('redraw scheduled when the out animation is over', nextChange(lt, 0, null, T) === T + 13000 && nextChange(lt, 0, null, T + 13000) === null);

// Moments from data messages
const payload = new TextEncoder().encode(JSON.stringify({ kind: 'moment', id: 'm1', text: 'BOSS DOWN', ms: 3000 }));
const m = readCue(payload, T);
t('data message read as a moment', m && m.text === 'BOSS DOWN' && m.until === T + 3000);
t('bad data message ignored', readCue(new TextEncoder().encode('nope'), T) === null && readCue(new TextEncoder().encode('{"kind":"alert"}'), T) === null);
t('moment drawn until its time', applyShow(plain, null, { now: T + 2999, offset: 0, moment: m }).layers.some((l) => l.props.kind === 'moment') && applyShow(plain, null, { now: T + 8000, offset: 0, moment: m }).layers.length === 1);

// Clean feed
const cleanShow = { ...gt, ...lt, goal: gt.goal, ticker: gt.ticker, clean: true };
const c = applyShow(scene, cleanShow, { now: T, offset: 0, moment: m });
const vis = (id) => c.layers.find((l) => l.id === id)?.visible;
t('clean feed hides overlays', vis('logo') === false && vis('cd') === false && vis('txt') === false);
t('clean feed keeps people, cameras, sound and the background', vis('grid') && vis('cam') && vis('music') && vis('bg'));
t('clean feed draws no fired graphics', !c.layers.some((l) => l.id.startsWith('show-')));
t('overlay rule', isOverlay(logo) && !isOverlay(bg) && !isOverlay(grid) && !isOverlay(music));
const nested = { ...scene, nested: [{ id: 'n', name: 'Inner', layers: [logo] }] };
t('clean feed reaches scenes inside the scene', applyShow(nested, cleanShow, { now: T, offset: 0, moment: null }).nested[0].layers[0].visible === false);
t('the saved scene is never changed', JSON.stringify(scene) === frozen);

// Keys: F, L, Shift+L, G, S; scene hotkeys win; M and others are not taken.
const withLast = { ...base, lastMoment: 'GG', lowerThird: lt.lowerThird };
t('F fires the last moment', showKeyAction('f', false, withLast, [])?.type === 'moment' && showKeyAction('f', false, base, []) === null);
t('L shows, Shift+L hides', showKeyAction('L', false, withLast, [])?.type === 'lowerThird' && showKeyAction('L', true, withLast, [])?.type === 'lowerThirdHide');
t('G toggles clean feed', showKeyAction('g', false, base, [])?.on === true && showKeyAction('g', false, { ...base, clean: true }, [])?.on === false);
t('S toggles the countdown', showKeyAction('s', false, base, [])?.op === 'toggle');
t('a scene hotkey wins', showKeyAction('g', false, base, ['g']) === null);
t('studio keys left alone', ['m', 'v', 'h', 'k', ' ', '?', 't', 'r'].every((k) => showKeyAction(k, false, withLast, []) === null));

if (fail) { console.log(`\n${fail} failed`); process.exit(1); }
console.log('\nall show checks passed');
