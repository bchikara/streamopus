// Run: node --experimental-strip-types lib/edit/__checks__/doc.check.mjs
// The editor's pure rules: split, delete with ripple, trim, reorder, restore,
// both time mappings, the player's jumps and drift steering, snapping, the
// people layout and the timeline sums.
import { registerHooks } from 'node:module';
// The app imports without file extensions (bundler resolution); let Node find the .ts files.
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const D = await import('../doc.ts');
const P = await import('../playback.ts');
const { snapTo } = await import('../snap.ts');
const L = await import('../layout.ts');
const T = await import('../timeline.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const near = (a, b, e = 1e-6) => a !== null && Math.abs(a - b) < e;
const doc = (clips, more = {}) => ({ v: 1, format: 'landscape', clips: clips.map(([start, end], i) => ({ id: `k${i}`, start, end })), people: {}, layouts: [{ id: 'l0', at: 0, kind: 'grid' }], overlays: [], sounds: [], captions: { on: false, style: 'default' }, audio: { loudness: '-16' }, ...more });
const shape = (d) => d.clips.map((c) => `${c.start}-${c.end}`).join(' ');
const ids = (d) => d.clips.map((c) => c.id).join(',');

// A 100 s take. WHOLE keeps it all; CUT keeps 0-10, 20-30, 50-60; MIXED plays 50-60 first.
const WHOLE = doc([[0, 100]]);
const CUT = doc([[0, 10], [20, 30], [50, 60]]);
const MIXED = doc([[50, 60], [0, 10], [20, 30]]);

t('total length', D.totalLength(WHOLE) === 100 && D.totalLength(CUT) === 30);
t('edited to source inside the first clip', near(D.editedToSource(CUT, 4), 4));
t('edited to source across a cut', near(D.editedToSource(CUT, 12.5), 22.5) && near(D.editedToSource(CUT, 25), 55));
t('a boundary belongs to the clip that starts there', D.locate(CUT, 10).index === 1 && near(D.locate(CUT, 10).source, 20));
t('the very end is the end of the last clip', D.locate(CUT, 30).index === 2 && near(D.locate(CUT, 30).source, 60));
t('past the end and before the start are held', near(D.editedToSource(CUT, 99), 60) && near(D.editedToSource(CUT, -3), 0));
t('source to edited', near(D.sourceToEdited(CUT, 22.5), 12.5) && near(D.sourceToEdited(CUT, 0), 0));
t('a cut moment maps to nothing', D.sourceToEdited(CUT, 15) === null && D.sourceToEdited(CUT, 75) === null);
t('the end of the last clip maps to the end', near(D.sourceToEdited(CUT, 60), 30));
t('a clip end that another clip starts at maps into that clip', near(D.sourceToEdited(doc([[0, 10], [10, 20]]), 10), 10));
t('reordered: edited to source', near(D.editedToSource(MIXED, 3), 53) && near(D.editedToSource(MIXED, 12), 2) && near(D.editedToSource(MIXED, 27), 27));
t('reordered: source to edited', near(D.sourceToEdited(MIXED, 2), 12) && near(D.sourceToEdited(MIXED, 55), 5));
let round = true;
for (const d of [WHOLE, CUT, MIXED]) for (let e = 0; e < D.totalLength(d); e += 0.37) round = round && near(D.sourceToEdited(d, D.editedToSource(d, e)), e, 0.0011);
t('edited -> source -> edited round-trips everywhere', round);
let back = true;
for (const d of [CUT, MIXED]) for (const c of d.clips) for (let s = c.start; s < c.end; s += 0.61) back = back && near(D.editedToSource(d, D.sourceToEdited(d, s)), s, 0.0011);
t('source -> edited -> source round-trips inside every clip', back);

const s1 = D.splitAt(WHOLE, 40);
t('split in the middle', s1 && shape(s1) === '0-40 40-100' && s1.clips[0].id === 'k0' && s1.clips[1].id !== 'k0');
t('split keeps the length', D.totalLength(s1) === 100);
t('split at the very start or end does nothing', D.splitAt(WHOLE, 0) === null && D.splitAt(WHOLE, 100) === null);
t('split on an existing cut does nothing', D.splitAt(CUT, 10) === null);
t('split a hair from an edge does nothing', D.splitAt(WHOLE, 0.02) === null && D.splitAt(WHOLE, 99.99) === null);
t('split across a cut lands in the right clip', shape(D.splitAt(CUT, 15)) === '0-10 20-25 25-30 50-60');
t('split in a reordered edit', shape(D.splitAt(MIXED, 5)) === '50-55 55-60 0-10 20-30');

t('delete inside one clip leaves two', shape(D.deleteRange(WHOLE, 10, 13.2)) === '0-10 13.2-100');
t('delete ripples: the length drops by what was removed', near(D.totalLength(D.deleteRange(WHOLE, 10, 13.2)), 96.8));
t('delete across several clips', shape(D.deleteRange(CUT, 5, 25)) === '0-5 55-60');
t('delete exactly one clip removes it', shape(D.deleteRange(CUT, 10, 20)) === '0-10 50-60');
t('delete from the start', shape(D.deleteRange(CUT, 0, 12)) === '22-30 50-60');
t('delete to the end', shape(D.deleteRange(CUT, 18, 30)) === '0-10 20-28');
t('delete with the ends swapped is the same', shape(D.deleteRange(CUT, 25, 5)) === '0-5 55-60');
t('slivers shorter than the shortest clip go too', shape(D.deleteRange(CUT, 0.02, 19.99)) === '50-60');
t('an empty range does nothing', D.deleteRange(CUT, 5, 5) === null);
t('deleting everything is refused', D.deleteRange(CUT, 0, 30) === null && D.deleteRange(WHOLE, -1, 200) === null);
t('untouched clips keep their ids', ids(D.deleteRange(CUT, 12, 14)).startsWith('k0,k1,') && ids(D.deleteRange(CUT, 12, 14)).endsWith(',k2'));
t('remove a clip', shape(D.removeClip(CUT, 'k1')) === '0-10 50-60');
t('the only clip cannot be removed', D.removeClip(WHOLE, 'k0') === null);

t('trim the start later', shape(D.trimClip(CUT, 'k1', 'start', 23, 100)) === '0-10 23-30 50-60');
t('trim the end out into the cut', shape(D.trimClip(CUT, 'k1', 'end', 40, 100)) === '0-10 20-40 50-60');
t('an edge stops at the next clip in the take', shape(D.trimClip(CUT, 'k1', 'end', 70, 100)) === '0-10 20-50 50-60');
t('an edge stops at the clip before it in the take', shape(D.trimClip(CUT, 'k1', 'start', 3, 100)) === '0-10 10-30 50-60');
t('an edge stops at the take', shape(D.trimClip(CUT, 'k2', 'end', 500, 100)) === '0-10 20-30 50-100' && shape(D.trimClip(doc([[5, 10]]), 'k0', 'start', -4, 100)) === '0-10');
t('a clip cannot be trimmed to nothing', shape(D.trimClip(CUT, 'k1', 'start', 99, 100)) === '0-10 29.95-30 50-60');
t('trim to where it already is does nothing', D.trimClip(CUT, 'k1', 'end', 30, 100) === null);
t('trim limits follow the take, not the order', near(D.trimBounds(MIXED, 'k0', 'start', 100).min, 30) && near(D.trimBounds(MIXED, 'k0', 'end', 100).max, 100));

t('move a clip to the front', shape(D.moveClip(CUT, 'k2', 0)) === '50-60 0-10 20-30');
t('move a clip to the end', shape(D.moveClip(CUT, 'k0', 2)) === '20-30 50-60 0-10');
t('move to where it is does nothing', D.moveClip(CUT, 'k1', 1) === null && D.moveClip(CUT, 'zz', 0) === null);
t('a move keeps the length and the ids', D.totalLength(D.moveClip(CUT, 'k2', 0)) === 30 && ids(D.moveClip(CUT, 'k2', 0)) === 'k2,k0,k1');

const gaps = D.removedSections(CUT, 100);
t('removed sections', gaps.map((g) => `${g.start}-${g.end}`).join(' ') === '10-20 30-50 60-100');
t('removed sections know their neighbours', gaps[0].after === 'k0' && gaps[0].before === 'k1' && gaps[2].after === 'k2' && gaps[2].before === undefined);
t('removed sections ignore the order', D.removedSections(MIXED, 100).map((g) => `${g.start}-${g.end}`).join(' ') === '10-20 30-50 60-100');
t('nothing removed from a whole take', D.removedSections(WHOLE, 100).length === 0 && D.removedSections(s1, 100).length === 0);
t('a cut at the start', D.removedSections(doc([[4, 100]]), 100)[0].before === 'k0' && D.removedSections(doc([[4, 100]]), 100)[0].after === undefined);
t('restore between neighbours joins them', shape(D.restoreSection(CUT, 10, 20)) === '0-30 50-60' && ids(D.restoreSection(CUT, 10, 20)) === 'k0,k2');
t('restore at the end grows the last clip', shape(D.restoreSection(CUT, 60, 100)) === '0-10 20-30 50-100');
t('restore at the start grows the first clip', shape(D.restoreSection(doc([[4, 100]]), 0, 4)) === '0-100');
t('restore when the neighbours were moved apart grows the one before', shape(D.restoreSection(MIXED, 30, 50)) === '50-60 0-10 20-50');
t('restore undoes a delete', shape(D.restoreSection(D.deleteRange(WHOLE, 10, 13.2), 10, 13.2)) === '0-100');
t('restore with no clip beside it comes back in take order', shape(D.restoreSection(doc([[0, 10], [50, 60]]), 20, 30)) === '0-10 20-30 50-60');

const LAY = doc([[0, 100]], { layouts: [{ id: 'a', at: 0, kind: 'grid' }, { id: 'b', at: 30, kind: 'speaker', focus: 'p2' }, { id: 'c', at: 60, kind: 'solo', focus: 'p1' }] });
t('layout over time', D.layoutAt(LAY, 10).kind === 'grid' && D.layoutAt(LAY, 30).kind === 'speaker' && D.layoutAt(LAY, 99).kind === 'solo');
t('no layouts means a grid', D.layoutAt(doc([[0, 1]], { layouts: [] }), 5).kind === 'grid');
t('person defaults', JSON.stringify(D.mixOf(WHOLE, 'p')) === '{"hidden":false,"muted":false,"volume":1}');
t('person changes keep the rest', JSON.stringify(D.mixOf(D.setPerson(D.setPerson(WHOLE, 'p', { muted: true }), 'p', { volume: 1.5 }), 'p')) === '{"hidden":false,"muted":true,"volume":1.5}');
t('lengths in words', D.spoken(3.2) === '3.2 s' && D.spoken(42.4) === '42 s' && D.spoken(64) === '1 min 4 s');

t('next jump: a cut', JSON.stringify(P.nextJump(CUT, 0)) === '{"at":10,"to":20,"index":1}' && P.nextJump(CUT, 1).to === 50);
t('next jump: none after the last clip', P.nextJump(CUT, 2) === null && P.nextJump(WHOLE, 0) === null);
t('next jump: a split plays straight through', P.nextJump(s1, 0) === null);
t('next jump: skips a split to the real cut', P.nextJump(doc([[0, 5], [5, 10], [20, 30]]), 0).at === 10);
t('next jump: a reorder jumps backwards', P.nextJump(MIXED, 0).to === 0);
t('steer: small slips are left alone', P.steer(0.02, false).action === 'hold' && P.steer(-0.03, false).action === 'hold');
t('steer: ahead slows down, behind speeds up', P.steer(0.1, false).speed < 1 && P.steer(-0.1, false).speed > 1 && P.steer(0.1, false).action === 'steer');
t('steer: keeps going until settled, then holds', P.steer(0.02, true).action === 'steer' && P.steer(0.005, true).action === 'hold');
t('steer: speed change stays gentle', P.steer(0.3, false).speed >= 0.92 && P.steer(-0.3, false).speed <= 1.08);
t('steer: a silent picture is held tighter and pulled faster', P.steer(-0.03, false, true).action === 'steer' && P.steer(-0.03, false).action === 'hold' && P.steer(-0.04, false, true).speed > P.steer(-0.05, false).speed && P.steer(-0.3, false, true).speed <= 1.12);
t('steer: a big slip is re-seeked', P.steer(0.5, false).action === 'seek' && P.steer(-2, true).action === 'seek');
t('steer: a clip at 2x is judged in the viewer\'s time (one frame step is not a slip; a seek needs twice the source slip)', P.steer(-0.03, false, true, 2).action === 'hold' && P.steer(-0.03, false, true).action === 'steer' && P.steer(0.5, false, false, 2).action === 'steer' && P.steer(0.8, false, false, 2).action === 'seek');
t('steer: a clip at 0.5x is held tighter in source time', P.steer(-0.03, false, false, 0.5).action === 'steer' && P.steer(-0.03, false).action === 'hold');
t('steer: speed 1 is unchanged', P.steer(0.1, false, false, 1).speed === P.steer(0.1, false).speed && P.steer(-0.03, false, true, 1).action === P.steer(-0.03, false, true).action);

t('snap: lands on the nearest point in reach', snapTo(10.2, [5, 10, 10.5], 0.4).value === 10 && snapTo(10.3, [5, 10, 10.5], 0.4).value === 10.5);
t('snap: left alone out of reach', snapTo(7, [5, 10], 0.4).value === 7 && snapTo(7, [5, 10], 0.4).to === null);

const seats = [{ id: 'a', personId: 'p1', kind: 'camera' }, { id: 'b', personId: 'p2', kind: 'camera' }, { id: 'c', personId: 'p2', kind: 'screen' }];
const inside = (r) => r.x >= -0.001 && r.y >= -0.001 && r.x + r.w <= 100.001 && r.y + r.h <= 100.001;
const area = (r) => r.w * r.h;
for (const format of ['landscape', 'portrait', 'square']) {
  const grid = L.seatRects(seats, { kind: 'grid' }, format);
  t(`${format}: grid gives every seat a tile inside the canvas`, grid.length === 3 && grid.every(inside) && grid.every((r) => area(r) > 0));
  const speaker = L.seatRects(seats, { kind: 'speaker', focus: 'p2' }, format);
  t(`${format}: speaker makes the focus the largest`, area(speaker[1]) > area(speaker[0]) && area(speaker[1]) > area(speaker[2]) && speaker.every(inside));
  const solo = L.seatRects(seats, { kind: 'solo', focus: 'p2' }, format);
  t(`${format}: solo shows only the focus`, area(solo[1]) > 0 && area(solo[0]) === 0 && area(solo[2]) === 0);
}
t('speaker with no focus features the first person', area(L.seatRects(seats, { kind: 'speaker' }, 'landscape')[0]) > area(L.seatRects(seats, { kind: 'speaker' }, 'landscape')[1]));
t('screen layout features the shared screen', area(L.seatRects(seats, { kind: 'screen' }, 'landscape')[2]) > area(L.seatRects(seats, { kind: 'screen' }, 'landscape')[0]));
t('no seats, no tiles', L.seatRects([], { kind: 'grid' }, 'landscape').length === 0);

t('zoom: cannot go below the whole edit in view', T.clampZoom(0.01, 1000, 7200) === 1000 / 7200);
t('zoom: capped', T.clampZoom(9999, 1000, 60) === T.MAX_PX_PER_SEC);
t('zoom: a short edit may fill the view', near(T.clampZoom(1, 1000, 10), 100));
t('zoom keeps the time under the pointer', near((T.scrollForZoom(500, 200, 10, 20) + 200) / 20, (500 + 200) / 10));
t('ruler steps are round and wide enough', T.tickStep(100) === 1 && T.tickStep(0.14) === 1800 && T.tickStep(400) === 0.5);
t('waveform detail follows the zoom', T.peakRate(5) === 10 && T.peakRate(30) === 20 && T.peakRate(90) === 50 && T.peakRate(400) === 100);
t('loudest point in a stretch', T.peakBetween([0.1, 0.9, 0.2, 0.4], 2, 0.5, 2) === 0.9 && T.peakBetween([0.1, 0.9, 0.2, 0.4], 2, 1, 2) === 0.4 && T.peakBetween([], 10, 0, 1) === 0);
const sp = D.spans(CUT);
t('drop index: before the first, between, after the last', T.dropIndex(sp, 'k2', 2) === 0 && T.dropIndex(sp, 'k2', 12) === 1 && T.dropIndex(sp, 'k0', 29) === 2 && T.dropIndex(sp, 'k0', 16) === 1);
t('timecode', T.timecode(7) === '0:07' && T.timecode(725) === '12:05' && T.timecode(3723) === '1:02:03' && T.timecode(7.25, true) === '0:07.25' && T.timecode(59.999, true) === '1:00.00');

console.log(fail ? `\n${fail} FAILED` : '\nALL PASS');
process.exit(fail ? 1 : 0);
