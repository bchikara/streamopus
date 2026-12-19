// Run: node --experimental-strip-types lib/edit/__checks__/keyframes.check.mjs
// Keyframes on added sources (../overlayKeys.ts over ../keyframes.ts): adding one changes nothing on screen;
// with keyframes, a move at the playhead goes to (or makes) the keyframe there and crop stays on the layer;
// interpolation and easing between keyframes; moving, deleting and the easing of a keyframe; where a keyframe
// sits on the timeline through a cut. The twin with the backend is held by backend utils/__checks__/keyframes.check.ts.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const KO = await import('../overlayKeys.ts');
const K = await import('../keyframes.ts');
const O = await import('../overlays.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra !== '' ? '  ' + JSON.stringify(extra) : '')); };
const near = (a, b, e = 1e-6) => Math.abs(a - b) < e;
const layer = { id: 'L', name: 'Logo', type: 'image', x: 10, y: 20, w: 20, h: 10, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: false, props: { src: 'x' } };
const doc0 = { v: 1, format: 'landscape', clips: [{ id: 'a', start: 0, end: 4 }, { id: 'b', start: 6, end: 20 }], people: {}, layouts: [], overlays: [{ id: 'o', start: 2, end: 12, layer }], sounds: [], captions: {}, audio: { loudness: '-16' } };
const o = (d) => d.overlays[0];
const box = (d, clock) => KO.keyedLayer(o(d), clock);

t('no keyframes: drawn as its layer', KO.keyedLayer(o(doc0), 3) === layer);
let d = KO.addKey(doc0, 'o', 1);
t('the first keyframe records where it is: nothing moves', d.overlays[0].keys.length === 1 && ['x', 'y', 'w', 'h', 'rotation', 'opacity'].every((k) => near(box(d, 0)[k], layer[k]) && near(box(d, 5)[k], layer[k])), d.overlays[0].keys);
t('a second press at the same moment does nothing', KO.addKey(d, 'o', 1) === null);
d = KO.patchAt(d, 'o', { x: 50, y: 60, w: 40, h: 20, rotation: 30, opacity: 0.5 }, 3);
t('a change at another moment adds a keyframe there', o(d).keys.length === 2 && o(d).keys[1].t === 3 && near(o(d).keys[1].s, 2), o(d).keys);
t('the layer itself is unchanged', JSON.stringify(o(d).layer) === JSON.stringify(layer));
const mid = box(d, 2);
t('half way: half way in place, size, rotation and opacity', near(mid.x + mid.w / 2, (20 + 70) / 2) && near(mid.w, 30) && near(mid.rotation, 15) && near(mid.opacity, 0.75), mid);
const end = box(d, 9);
t('after the last keyframe it holds there', near(end.x, 50) && near(end.y, 60) && near(end.w, 40) && near(end.h, 20));
d = KO.patchAt(d, 'o', { crop: { t: 10, r: 0, b: 0, l: 0 } }, 2);
t('crop goes to the layer, not a keyframe', o(d).keys.length === 2 && o(d).layer.crop.t === 10);
d = KO.patchAt(d, 'o', { x: 0 }, 3);
t('a change on a keyframe changes that keyframe', o(d).keys.length === 2 && near(box(d, 3).x, 0));
d = KO.setKeyEase(d, 'o', 1, 'in');
t('easing of the stretch after a keyframe', o(d).keys[0].ease === 'in' && near(box(d, 2).opacity, 1 - 0.5 * K.eased('in', 0.5)));
t('linear easing is not stored', !('ease' in o(KO.setKeyEase(d, 'o', 1, 'linear')).keys[0]));
const moved = KO.moveKey(d, 'o', 3, 5, 10);
t('a keyframe moved in time', o(moved).keys[1].t === 5 && o(moved).keys.length === 2);
t('moved past the end: held at the end of what is seen', o(KO.moveKey(d, 'o', 3, 99, 10)).keys[1].t === 10);
t('moving one onto another replaces it', o(KO.moveKey(d, 'o', 3, 1, 10)).keys.length === 1);
const gone = KO.removeKey(KO.removeKey(d, 'o', 1), 'o', 3);
t('deleting every keyframe removes the key (stored as before)', !('keys' in o(gone)));
// The overlay shows from source 2: 2-4 is seen, 4-6 is cut, then 6-12. Clock 3 is source 7, edited 5.
t('a keyframe sits on the timeline at its clock through the cut', KO.keyEdited(d, o(d), 1) === 3 && KO.keyEdited(d, o(d), 3) === 5 && O.overlayClock(d, o(d), 5) === 3, [KO.keyEdited(d, o(d), 3)]);
t('with keyframes and no playhead on it, a change goes to the layer', near(o(KO.patchAt(doc0, 'o', { x: 1 }, null)).layer.x, 1));

console.log(fail ? `\n${fail} FAILED` : '\nALL PASS');
process.exit(fail ? 1 : 0);
