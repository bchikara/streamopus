// Run: node --experimental-strip-types lib/edit/__checks__/cut-merge.check.mjs
// Co-editing phase 2 (lib/edit/cutMerge.ts through lib/edit/merge.ts merge3): two people cutting at once both keep
// their cuts; the same stretch cut by both is cut once and named; a setting both changed keeps the saved one;
// a cut beats a setting change on what it removes; a reconnect that replays changes already stored changes nothing;
// an offline editor's cuts land on several saves made meanwhile.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const M = await import('../merge.ts');
const C = await import('../cutMerge.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const J = (x) => JSON.stringify(x);
const doc = (clips) => ({ v: 1, format: 'landscape', clips, people: {}, layouts: [], overlays: [], sounds: [], captions: { on: true, style: 'clean' }, audio: { loudness: '-16' } });
const cover = (d) => J(C.coverage(d.clips).map((r) => [r.from, r.to]));
const base = doc([{ id: 'k0', start: 0, end: 20 }]);

// Concurrent cuts in different places of the same clip (phase 1 lost one of them).
const a = doc([{ id: 'k0', start: 0, end: 4 }, { id: 'a1', start: 6, end: 20 }]);
const b = doc([{ id: 'k0', start: 0, end: 12 }, { id: 'b1', start: 15, end: 20 }]);
const m1 = M.merge3(base, a, b);
t('concurrent cuts: both kept', cover(m1.doc) === J([[0, 4], [6, 12], [15, 20]]) && m1.conflicts.length === 0, cover(m1.doc));
t('either order gives the same take', cover(M.merge3(base, b, a).doc) === cover(m1.doc));
t('concurrent cuts: no overlap reported', m1.overlaps.length === 0);
t('clips stay in take order', J(m1.doc.clips.map((c) => c.start)) === J([0, 6, 15]));

// Trims at both ends at once.
const trimA = doc([{ id: 'k0', start: 2, end: 20 }]);
const trimB = doc([{ id: 'k0', start: 0, end: 17 }]);
t('trims at both ends: both kept', cover(M.merge3(base, trimA, trimB).doc) === J([[2, 17]]));

// Same stretch cut by both: cut once, named as an overlap, no conflict.
const sa = doc([{ id: 'k0', start: 0, end: 5 }, { id: 's1', start: 8, end: 20 }]);
const sb = doc([{ id: 'k0', start: 0, end: 6 }, { id: 's2', start: 10, end: 20 }]);
const m2 = M.merge3(base, sa, sb);
t('same stretch: everything either cut goes', cover(m2.doc) === J([[0, 5], [10, 20]]), cover(m2.doc));
t('same stretch: the overlap is named', J(m2.overlaps) === J([{ from: 6, to: 8 }]) && m2.conflicts.length === 0, J(m2.overlaps));

// A setting both changed differently on the same stretch: the saved one wins, a conflict.
const fastA = doc([{ id: 'k0', start: 0, end: 20, speed: 2 }]);
const fastB = doc([{ id: 'k0', start: 0, end: 20, speed: 1.5 }]);
const m3 = M.merge3(base, fastA, fastB);
t('same setting both changed: saved wins, conflict', m3.doc.clips[0].speed === 2 && m3.conflicts.includes('the cuts'));

// A setting on one side, a cut on the other: the cut wins over what it removes, the setting stays on the rest.
const cutA = doc([{ id: 'k0', start: 0, end: 8 }, { id: 'c1', start: 12, end: 20 }]);
const slowB = doc([{ id: 'k0', start: 0, end: 20, speed: 0.5 }]);
const m4 = M.merge3(base, cutA, slowB);
t('cut and setting: cut kept, setting on every remaining piece', cover(m4.doc) === J([[0, 8], [12, 20]]) && m4.doc.clips.every((c) => c.speed === 0.5) && m4.conflicts.length === 0, J(m4.doc.clips));

// One side brings a cut stretch back while the other cuts elsewhere.
const holed = doc([{ id: 'k0', start: 0, end: 5 }, { id: 'k1', start: 10, end: 20 }]);
const undoA = doc([{ id: 'k0', start: 0, end: 20 }]);
const cutB = doc([{ id: 'k0', start: 0, end: 5 }, { id: 'k1', start: 10, end: 15 }]);
t('restore and cut elsewhere: both kept', cover(M.merge3(holed, cutB, undoA).doc) === J([[0, 15]]), cover(M.merge3(holed, cutB, undoA).doc));

// A moved clip with a cut on the other side.
const three = doc([{ id: 'x', start: 0, end: 5 }, { id: 'y', start: 5, end: 10 }, { id: 'z', start: 10, end: 15 }]);
const moved = doc([{ id: 'z', start: 10, end: 15 }, { id: 'x', start: 0, end: 5 }, { id: 'y', start: 5, end: 10 }]);
const cutY = doc([{ id: 'x', start: 0, end: 5 }, { id: 'y', start: 5, end: 7 }, { id: 'z', start: 10, end: 15 }]);
const m5 = M.merge3(three, cutY, moved);
t('move and cut: both kept', J(m5.doc.clips.map((c) => c.id)) === J(['z', 'x', 'y']) && m5.doc.clips[2].end === 7, J(m5.doc.clips));
t('both moved differently: saved order wins, conflict', M.merge3(three, moved, doc([three.clips[1], three.clips[0], three.clips[2]])).conflicts.includes('the cuts'));

// A freeze frame added on one side, a cut on the other.
const frozen = doc([{ id: 'k0', start: 0, end: 20 }, { id: 'f', start: 20, end: 20, hold: 3 }]);
const cutOnly = doc([{ id: 'k0', start: 0, end: 10 }]);
const m6 = M.merge3(base, cutOnly, frozen);
t('freeze added and cut: both kept', cover(m6.doc) === J([[0, 10]]) && m6.doc.clips.some((c) => c.id === 'f'), J(m6.doc.clips));

// Reconnect replay: a save whose answer was lost is merged again onto a store that already has it: nothing changes.
const stored = M.merge3(base, a, b).doc;
const replay = M.merge3(base, stored, b);
t('replay of an already stored change: no change, no conflict', cover(replay.doc) === cover(stored) && replay.conflicts.length === 0 && replay.overlaps.length === 0, cover(replay.doc));

// Offline editor: two saves landed while away (base -> s1 -> s2); my cuts made on base land on s2.
// (s1, the first of the two, is what s2 was made on: it needs no part in the merge.)
const s2 = doc([{ id: 'k0', start: 0, end: 3 }, { id: 'p', start: 4, end: 16 }]);
const offline = doc([{ id: 'k0', start: 0, end: 9 }, { id: 'q', start: 11, end: 20 }]);
const m7 = M.merge3(base, s2, offline);
t('offline cuts land on several saves', cover(m7.doc) === J([[0, 3], [4, 9], [11, 16]]), cover(m7.doc));

// Nothing left: the saved side is kept.
const allA = doc([{ id: 'k0', start: 0, end: 10 }]);
const allB = doc([{ id: 'k0', start: 10, end: 20 }]);
t('a merge that would leave nothing keeps the saved side', cover(M.merge3(base, allA, allB).doc) === J([[0, 10]]) && M.merge3(base, allA, allB).conflicts.includes('the cuts'));

t('cutRanges reads cuts and restores', J(C.cutRanges(holed.clips, undoA.clips)) === J({ cut: [], restored: [{ from: 5, to: 10 }] }));
if (fail) { console.log(`${fail} failed`); process.exit(1); }
console.log('cut-merge: all passed');
