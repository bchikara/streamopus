// Run: node --experimental-strip-types lib/edit/__checks__/tile-keys.check.mjs
// Keyframes on people's tiles (lib/edit/tileKeyOps.ts, lib/edit/tileKeys.ts) and the grade's editor-side rules
// (lib/edit/grade.ts, lib/edit/pictureOps.ts): adding a keyframe changes nothing on screen, a change at the playhead
// goes to the keyframe there or adds one, removing the last gives back the very same document; the tile's box moves,
// scales about its centre, turns and fades with the easing set; a neutral grade or effects are not stored.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const O = await import('../tileKeyOps.ts');
const K = await import('../tileKeys.ts');
const P = await import('../pictureOps.ts');
const G = await import('../grade.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const near = (a, b, e = 1e-6) => Math.abs(a - b) < e;
const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const doc = (more = {}) => ({ v: 1, format: 'landscape', clips: [{ id: 'k0', start: 0, end: 100 }], people: {}, layouts: [{ id: 'l0', at: 0, kind: 'grid' }], overlays: [], sounds: [], captions: { on: false, style: 'default' }, audio: { loudness: '-16' }, ...more });

const base = doc();
const one = O.addTileKey(base, A, 'camera', 2);
t('add records the tile as it is (neutral)', JSON.stringify(O.tileKeysOf(one, A, 'camera')) === '[{"t":2,"x":0,"y":0,"s":1,"r":0,"o":1}]', JSON.stringify(one.people));
t('add on a keyframe does nothing', O.addTileKey(one, A, 'camera', 2.001) === null);
const moved = O.setTileAt(one, A, 'camera', 2, { x: 10 });
t('a change at the playhead goes to the keyframe there', O.tileKeysOf(moved, A, 'camera').length === 1 && O.tileKeysOf(moved, A, 'camera')[0].x === 10);
const two = O.setTileAt(moved, A, 'camera', 4, { s: 2 });
const keys = O.tileKeysOf(two, A, 'camera');
t('a change elsewhere adds a keyframe holding the rest', keys.length === 2 && keys[1].t === 4 && keys[1].x === 10 && keys[1].s === 2, JSON.stringify(keys));
const eased = O.setTileKeyEase(two, A, 'camera', 2, 'inOut');
t('easing set on the leaving keyframe', O.tileKeysOf(eased, A, 'camera')[0].ease === 'inOut');
const rect = { x: 10, y: 10, w: 40, h: 30 };
const mid = K.tileBoxAt(rect, O.tileKeysOf(eased, A, 'camera'), 3);
t('halfway with ease in and out: scale 1.5 about the centre', near(mid.w, 60) && near(mid.x + mid.w / 2, 40), JSON.stringify(mid));
const quarter = K.tileBoxAt(rect, O.tileKeysOf(eased, A, 'camera'), 2.5);
t('a quarter in with ease in and out is an eighth of the way', near(quarter.w, 40 * (1 + 0.125)), JSON.stringify(quarter));
t('before the first keyframe it holds the first', near(K.tileBoxAt(rect, O.tileKeysOf(eased, A, 'camera'), 0).x, 20));
t('the screen keeps its own keyframes', O.tileKeysOf(eased, A, 'screen').length === 0);
const back = O.removeTileKey(O.removeTileKey(two, A, 'camera', 4), A, 'camera', 2);
t('removing every keyframe gives back the same document', JSON.stringify(back) === JSON.stringify(base), JSON.stringify(back.people));
t('clear on nothing does nothing', O.clearTileKeys(base, A, 'camera') === null);
t('limits: offsets held to the canvas, opacity 0..1', JSON.stringify(K.cleanTileKey({ t: -1, x: 500, y: -500, s: 99, r: 9999, o: 3 })) === '{"t":0,"x":100,"y":-100,"s":10,"r":720,"o":1}');

// Grade in the editor's document rules.
t('a neutral grade and effects are not stored', P.cleanPicture({ grade: { lift: { h: 10, a: 0, l: 0 }, curves: { m: [[0, 0], [1, 1]] } }, effects: { blur: 0 } }) === undefined);
const graded = P.cleanPicture({ grade: { gain: { h: 30, a: 0.5, l: 0 } }, effects: { vignette: 0.4 } });
t('a set grade and effects are kept', graded?.grade?.gain?.a === 0.5 && graded?.effects?.vignette === 0.4, JSON.stringify(graded));
t('curve points: the straight line is the same as no curve', G.curveIsLine([[0, 0], [1, 1]]) && G.curveIsLine(undefined) && !G.curveIsLine([[0, 0], [0.5, 0.6], [1, 1]]));
t('secondary: a picked range takes its hue and leaves the opposite hue alone', G.secondaryWeight(G.DEFAULT_SECONDARY, 25, 0.6) === 1 && G.secondaryWeight(G.DEFAULT_SECONDARY, 205, 0.6) === 0);

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
