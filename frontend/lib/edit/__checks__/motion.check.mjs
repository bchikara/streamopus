// Run: node --experimental-strip-types lib/edit/__checks__/motion.check.mjs
// Entry and exit animations of added sources (../overlayMotion.ts): the timing
// rule (in at the real start, out at the real end, both shortened in
// proportion when they do not fit), the drawn frame of every preset at its
// ends and in the middle, typewriter on text only, and the doc changes.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const M = await import('../overlayMotion.ts');
const O = await import('../overlays.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + JSON.stringify(extra) : '')); };
const near = (a, b, e = 1e-6) => Math.abs(a - b) < e;
const CANVAS = { w: 1920, h: 1080 };
const layer = (type = 'text', more = {}) => ({ id: 'L', name: 'L', type, x: 10, y: 70, w: 40, h: 15, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: false, props: { text: 'Hello world' }, ...more });
const ov = (enter, exit, more = {}) => ({ id: 'o1', start: 0, end: 10, layer: layer(), ...(enter ? { enter } : {}), ...(exit ? { exit } : {}), ...more });

// ---- timing
const o = ov({ kind: 'fade', sec: 0.5 }, { kind: 'fade', sec: 1 });
t('fits: lengths as set', JSON.stringify(M.motionTimes(o, 10)) === JSON.stringify({ enter: 0.5, exit: 1 }));
const short = M.motionTimes(o, 0.6);
t('too long: shortened in proportion to the time seen', near(short.enter, 0.2) && near(short.exit, 0.4), short);
t('no animations: nothing moves', M.motionAt(ov(), 0, 10) === null);
t('first frame of the entry: gone', M.motionAt(o, 0, 10)?.p === 0 && M.motionAt(o, 0, 10)?.edge === 'enter');
t('half way into the entry', near(M.motionAt(o, 0.25, 10).p, 0.5));
t('entry done: in place', M.motionAt(o, 0.5, 10) === null && M.motionAt(o, 5, 10) === null);
t('exit starts exactly its length before the end', M.motionAt(o, 9, 10) === null && M.motionAt(o, 9.001, 10)?.edge === 'exit');
t('exit half way', near(M.motionAt(o, 9.5, 10).p, 0.5));
t('last moment: gone', M.motionAt(o, 10, 10).p === 0);
t('entry only: no exit', M.motionAt(ov({ kind: 'pop', sec: 1 }), 9.99, 10) === null);

// ---- frames per preset (layer 10..50 x 70..85 %)
const L = layer();
const at = (kind, p, edge = 'enter', dir) => M.motionFrame({ motion: { kind, sec: 1, ...(dir ? { dir } : {}) }, edge, p }, L, CANVAS);
for (const k of M.MOTION_KINDS) {
  const end = at(k, 1);
  t(`${k}: in place at p=1`, end.opacity === 1 && near(end.tx, 0) && near(end.ty, 0) && near(end.scale, 1) && (k !== 'typewriter' || end.reveal === 11), end);
}
t('fade: gone at 0, part way at 0.5', at('fade', 0).opacity === 0 && near(at('fade', 0.5).opacity, 0.75));
t('rise: starts low and transparent', at('rise', 0).opacity === 0 && near(at('rise', 0).ty, M.RISE_PCT));
const sl = at('slide', 0, 'enter', 'left');
t('slide from the left: starts fully off the frame', sl.tx <= -(10 + 40) && sl.opacity === 1, sl);
t('slide from the right: starts off the right edge', 10 + at('slide', 0, 'enter', 'right').tx >= 100);
t('slide from the bottom: starts below the frame', 70 + at('slide', 0, 'enter', 'bottom').ty >= 100);
const popPeak = Math.max(...Array.from({ length: 101 }, (_, i) => at('pop', i / 100).scale));
t('pop: starts small and overshoots a little', near(at('pop', 0).scale, 0.6) && popPeak > 1.01 && popPeak < 1.06, popPeak);
t('pop: scales about the box middle', near(at('pop', 0.5).origin.x, 30) && near(at('pop', 0.5).origin.y, 77.5));
t('wipe from the left: nothing, then all', at('wipe', 0, 'enter', 'left').clip === 'inset(0 90% 0 0)' && at('wipe', 1, 'enter', 'left').clip === 'inset(0 50% 0 0)', [at('wipe', 0, 'enter', 'left').clip, at('wipe', 1, 'enter', 'left').clip]);
t('wipe from the top: clips from the bottom', at('wipe', 0, 'enter', 'top').clip === 'inset(0 0 30% 0)');
t('typewriter: characters in step', at('typewriter', 0).reveal === 0 && at('typewriter', 0.5).reveal === 5 && at('typewriter', 1).reveal === 11);
const img = M.motionFrame({ motion: { kind: 'typewriter', sec: 1 }, edge: 'enter', p: 0.5 }, layer('image'), CANVAS);
t('typewriter on an image: a fade', img.reveal === null && img.opacity < 1);
t('typed: only text layers get the reveal', M.typed(L, at('typewriter', 0.5)).props.reveal === 5 && M.typed(layer('image'), at('typewriter', 0.5)).props.reveal === undefined && M.typed(L, null) === L);
t('css: nothing when in place', JSON.stringify(M.motionCss(null)) === '{}');
const css = M.motionCss(at('pop', 0.2));
t('css: pop has scale, origin and opacity', /scale\(/.test(css.transform) && css.transformOrigin === '30% 77.5%' && css.opacity < 1, css);
t('css: a slide is a translate in canvas %', /^translate\(-?\d/.test(M.motionCss(sl).transform));
// rotated box
const rot = M.boxOf({ x: 40, y: 40, w: 20, h: 20, rotation: 45 }, CANVAS);
t('rotated box is wider than the layer', rot.x1 - rot.x0 > 20 && near((rot.x0 + rot.x1) / 2, 50));

// ---- exit is the entry played backwards
t('exit at p is the entry at p', JSON.stringify(at('rise', 0.3, 'exit')) === JSON.stringify(at('rise', 0.3, 'enter')));

// ---- doc changes
const doc = { overlays: [ov(), { ...ov(), id: 'o2', layer: layer('image') }] };
const d1 = M.setMotion(doc, 'o1', 'enter', { kind: 'wipe', sec: 0.5, dir: 'left' });
t('setMotion sets one end', d1.overlays[0].enter.kind === 'wipe' && !d1.overlays[0].exit && doc.overlays[0].enter === undefined);
t('setMotion: same value is no change', M.setMotion(d1, 'o1', 'enter', { kind: 'wipe', sec: 0.5, dir: 'left' }) === null);
const d2 = M.setMotion(d1, 'o1', 'enter', null);
t('setMotion null removes it (no key left)', !('enter' in d2.overlays[0]));
const d3 = M.motionToAll(M.setMotion(doc, 'o1', 'enter', { kind: 'typewriter', sec: 1 }), M.setMotion(doc, 'o1', 'enter', { kind: 'typewriter', sec: 1 }).overlays[0]);
t('apply to all: typewriter becomes a fade on an image', d3.overlays[1].enter.kind === 'fade' && d3.overlays[0].enter.kind === 'typewriter');
t('newMotion: slide and wipe get a side, typewriter is longer', M.newMotion('slide').dir === 'left' && M.newMotion('typewriter').sec === M.DEFAULT_TYPE_SEC && M.newMotion('fade').sec === M.DEFAULT_MOTION_SEC);
t('newMotion keeps the length and side when switching', M.newMotion('wipe', { kind: 'slide', sec: 1.3, dir: 'top' }).sec === 1.3 && M.newMotion('wipe', { kind: 'slide', sec: 1.3, dir: 'top' }).dir === 'top');

// ---- through cuts: one entry at the real start, none at an internal cut (overlay clock is continuous)
const edit = { v: 1, format: 'landscape', clips: [{ id: 'a', start: 0, end: 4 }, { id: 'b', start: 6, end: 12 }], people: {}, layouts: [], overlays: [], sounds: [], captions: { on: false }, audio: { loudness: '-16' } };
const cutOv = ov({ kind: 'fade', sec: 0.5 }, { kind: 'fade', sec: 0.5 }, { start: 2, end: 10 });
const seen = O.overlayPieces(edit, cutOv).reduce((s, p) => s + (p.to - p.from), 0);
const movingAt = (e) => M.motionAt(cutOv, O.overlayClock(edit, cutOv, e), seen) !== null;
t('seen time skips the cut part', near(seen, 6));
t('animates at its start and end, not at the cut', movingAt(2.1) && !movingAt(3.99) && !movingAt(4.01) && movingAt(7.8) && !movingAt(7.4), { seen });

console.log(fail ? `${fail} FAILED` : 'all passed');
process.exit(fail ? 1 : 0);
