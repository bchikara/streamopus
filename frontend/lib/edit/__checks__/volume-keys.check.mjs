// Run: node --experimental-strip-types lib/edit/__checks__/volume-keys.check.mjs
// Volume points (lib/edit/volumeKeys.ts, curve in clipGain.ts): the level between points is a straight
// line, held flat outside them; points times the clip volume, with fades; a clip at 2x or reversed
// places its points by its speed (clipTime.ts); points survive split (each piece keeps its own and the
// level at the cut), restore (joined again), detach and reattach; adding a point changes nothing until
// it is moved; removing the last folds its level into the volume; sound rows the same on file time;
// an edit without points gives exactly the curve it gave before.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const K = await import('../volumeKeys.ts');
const G = await import('../clipGain.ts');
const A = await import('../clipAudio.ts');
const D = await import('../doc.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + JSON.stringify(extra) : '')); };
const near = (a, b, e = 1e-6) => typeof a === 'number' && Math.abs(a - b) < e;
const base = (clips, sounds = []) => ({ v: 1, format: 'landscape', clips, people: {}, layouts: [], overlays: [], sounds, captions: {}, audio: { loudness: '-16' } });
const level = (doc, t0) => G.gainOn(A.clipCurve(doc), t0);

// ---- the line between points
const d = base([{ id: 'a', start: 10, end: 20, audio: { keys: [[12, 1], [14, 0.5]] } }]);
t('before the first point the level is the first point', near(level(d, 1), 1));
t('half way between points: half way in level', near(level(d, 3), 0.75));
t('after the last point the level holds', near(level(d, 8), 0.5));
const dv = base([{ id: 'a', start: 10, end: 20, audio: { volume: 1.5, keys: [[12, 1], [14, 0.5]] } }]);
t('points multiply the clip volume', near(level(dv, 4), 0.75) && near(level(dv, 1), 1.5));
const dc = base([{ id: 'a', start: 10, end: 20, audio: { volume: 2, keys: [[12, 1], [14, 4]] } }]);
t('the level is held to 200%', near(level(dc, 8), 2));
const df = base([{ id: 'a', start: 10, end: 20, audio: { fadeIn: 2, keys: [[11, 1], [13, 0.5]] } }]);
t('with a fade in: the point inside the fade is fade times point', near(level(df, 1), 0.5) && near(level(df, 2), 0.75));
const ds = base([{ id: 'a', start: 10, end: 20, speed: 2, audio: { keys: [[12, 1], [14, 0.5]] } }]);
t('at 2x a point 4 s into the take sounds 2 s into the clip', near(level(ds, 1), 1) && near(level(ds, 2), 0.5) && near(level(ds, 1.5), 0.75));
const dr = base([{ id: 'a', start: 10, end: 20, reverse: true, audio: { keys: [[12, 1], [14, 0.5]] } }]);
t('reversed: points placed from the clip end (it is silent, but the curve places them right)', near(G.gainOn(G.clipKeys(dr.clips[0], 0), 6), 0.5) && near(G.gainOn(G.clipKeys(dr.clips[0], 0), 8), 1));
const two = base([{ id: 'a', start: 0, end: 5 }, { id: 'b', start: 10, end: 20, audio: { keys: [[10, 0], [20, 1]] } }]);
t('points on a later clip sit at its place in the edit', near(level(two, 10), 0.5) && near(level(two, 2), 1));
t('the join into a clip that starts silent still ramps over 20 ms', A.clipCurve(two).some(([x, g]) => near(x, 4.99) && near(g, 1)) && near(level(two, 5.01), 0.001, 1e-3));

// ---- old edits: exactly the old curve
const plain = base([{ id: 'a', start: 0, end: 10, audio: { volume: 0.5, fadeIn: 1, fadeOut: 2 } }, { id: 'b', start: 20, end: 30 }]);
t('an edit without points gives the same corners as before', JSON.stringify(A.clipCurve(plain)) === JSON.stringify([[0, 0], [1, 0.5], [8, 0.5], [9.99, 0.0024999999999999467], [10.01, 1], [20, 1]]), A.clipCurve(plain));
t('points all at 1 change nothing (no curve at all)', A.clipCurve(base([{ id: 'a', start: 0, end: 10, audio: { keys: [[2, 1], [5, 1]] } }])).length === 0);

// ---- editing points on a clip
const e0 = base([{ id: 'a', start: 10, end: 20, audio: { volume: 0.5 } }]);
const add1 = K.addClipKey(e0, 'a', 2);
t('a point is added on the line as it is (nothing heard changes)', add1 && JSON.stringify(add1.doc.clips[0].audio.keys) === '[[12,1]]' && near(K.clipLine(add1.doc.clips[0], 2), 0.5));
const add2 = K.addClipKey(add1.doc, 'a', 6);
const moved = K.moveClipKey(add2.doc, 'a', 1, 6, 0.25);
t('dragging a point to 25% heard sets it to half the 50% volume', near(moved.clips[0].audio.keys[1][1], 0.5) && near(level(moved, 8), 0.25));
const blocked = K.moveClipKey(moved, 'a', 0, 9, 0.5);
t('a point cannot pass its neighbour', blocked.clips[0].audio.keys[0][0] < blocked.clips[0].audio.keys[1][0], blocked.clips[0].audio.keys);
t('views list the points with the level heard', JSON.stringify(K.clipKeyViews(moved.clips[0]).map((v) => [v.offset, v.level])) === '[[2,0.5],[6,0.25]]');
const r1 = K.removeClipKey(moved, 'a', 0);
t('removing one point keeps the others', r1.clips[0].audio.keys.length === 1 && r1.clips[0].audio.volume === 0.5);
const r2 = K.removeClipKey(r1, 'a', 0);
t('removing the last point folds its level into the volume (the line stays)', !r2.clips[0].audio.keys && near(r2.clips[0].audio.volume, 0.25));
const twoX = K.addClipKey(base([{ id: 'a', start: 10, end: 20, speed: 2 }]), 'a', 2);
t('at 2x a point added 2 s into the clip is stored 4 s into the take', twoX.doc.clips[0].audio.keys[0][0] === 14);
t('no points on a freeze frame, a reversed clip or a silent clip', !K.addClipKey(base([{ id: 'a', start: 3, end: 3, hold: 2 }]), 'a', 1) && !K.addClipKey(base([{ id: 'a', start: 0, end: 5, reverse: true }]), 'a', 1) && !K.addClipKey(base([{ id: 'a', start: 0, end: 5, audio: { volume: 0 } }]), 'a', 1));
t('clearing points keeps the volume', JSON.stringify(K.clearClipKeys(moved, 'a').clips[0].audio) === '{"volume":0.5}');

// ---- through split, restore, detach
const k3 = base([{ id: 'a', start: 0, end: 10, audio: { keys: [[2, 1], [8, 0]] } }]);
const sp = D.splitAt(k3, 5);
t('split: each piece keeps its points and the level at the cut', JSON.stringify(sp.clips[0].audio.keys) === '[[2,1],[5,0.5]]' && JSON.stringify(sp.clips[1].audio.keys) === '[[5,0.5],[8,0]]', sp.clips.map((c) => c.audio));
t('split: the curve sounds the same', [1, 3, 5, 7, 9].every((x) => near(level(sp, x), level(k3, x), 1e-3)));
const cut = D.deleteRange(sp, 5, 7);
const back = D.restoreSection(cut, 5, 7);
t('restoring the cut joins the pieces, with points that sound as before', back.clips.length === 1 && [1, 3, 5, 6, 7, 9].every((x) => near(level(back, x), level(k3, x), 2e-3)), back.clips[0].audio);
const det = A.detachSound(k3, 'a');
const row = det.doc.sounds[0];
t('detach: the row gets the clip points (same clock: SOURCE seconds)', JSON.stringify(row.keys) === '[[2,1],[8,0]]');
const re = A.reattachSound(det.doc, row.id);
t('reattach: the points come back to the clip', JSON.stringify(re.clips[0].audio.keys) === '[[2,1],[8,0]]');

// ---- sound rows
const snd = { id: 's', src: 'https://x/a.mp3', name: 'Bed', at: 5, start: 10, end: 30, volume: 0.2 };
const sd = base([{ id: 'a', start: 0, end: 60 }], [snd]);
const sa = K.addSoundKey(sd, 's', 4);
t('a sound point is stored on its file clock (start 10 + 4 s)', JSON.stringify(sa.doc.sounds[0].keys) === '[[14,1]]');
const sb = K.addSoundKey(sa.doc, 's', 8);
const sm = K.moveSoundKey(sb.doc, 's', 1, 8, 0.8);
t('raising a music bed from 20% to 80% under one point (x4)', near(sm.sounds[0].keys[1][1], 4) && near(K.soundLine(sm.sounds[0], 10), 0.8));
const rp = G.rowPoints(5, 20, 0.2, 0, 0, G.rowKeys(5, 10, sm.sounds[0].keys));
t('the row curve: 20% to the first point, ramp to 80%, 80% after', near(G.gainOn(rp, 7), 0.2) && near(G.gainOn(rp, 11), 0.5) && near(G.gainOn(rp, 20), 0.8));
const sr = K.removeSoundKey(K.removeSoundKey(sm, 's', 0), 's', 0);
t('removing both points folds the level into the volume', !sr.sounds[0].keys && near(sr.sounds[0].volume, 0.8));
t('a row without points has the same curve as before', JSON.stringify(G.rowPoints(5, 20, 0.2, 1, 2)) === JSON.stringify(G.rowPoints(5, 20, 0.2, 1, 2, undefined)));

console.log(fail ? `\n${fail} FAILED` : '\nALL PASS');
process.exit(fail ? 1 : 0);
