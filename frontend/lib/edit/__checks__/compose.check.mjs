// Run: node --experimental-strip-types lib/edit/__checks__/compose.check.mjs
// What is added to an edit and how it follows the content: every layout kind
// on every canvas, layout sections over time, and overlays through cuts
// (follows, shortens, hides, returns).
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const D = await import('../doc.ts');
const A = await import('../anchor.ts');
const L = await import('../layout.ts');
const Y = await import('../layouts.ts');
const O = await import('../overlays.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const near = (a, b, e = 1e-3) => a !== null && a !== undefined && Math.abs(a - b) < e;
const doc = (clips, more = {}) => ({ v: 1, format: 'landscape', clips: clips.map(([start, end], i) => ({ id: `k${i}`, start, end })), people: {}, layouts: [{ id: 'l0', at: 0, kind: 'grid' }], overlays: [], sounds: [], captions: { on: false, style: 'default' }, audio: { loudness: '-16' }, ...more });
const WHOLE = doc([[0, 100]]);
const DUR = 100;

// ---- layout kinds on every canvas
const two = [{ id: 'a', personId: 'p1', kind: 'camera' }, { id: 'b', personId: 'p2', kind: 'camera' }];
const three = [...two, { id: 'c', personId: 'p3', kind: 'voice' }];
const shared = [...two, { id: 's', personId: 'p2', kind: 'screen' }];
const inside = (r) => r.w === 0 || (r.x >= -0.001 && r.y >= -0.001 && r.x + r.w <= 100.001 && r.y + r.h <= 100.001);
const area = (r) => r.w * r.h;
const apart = (a, b) => a.x + a.w <= b.x + 0.001 || b.x + b.w <= a.x + 0.001 || a.y + a.h <= b.y + 0.001 || b.y + b.h <= a.y + 0.001;
const SIZE = { landscape: [1920, 1080], portrait: [1080, 1920], square: [1080, 1080] };
const shape = (r, f) => (r.w * SIZE[f][0]) / (r.h * SIZE[f][1]);
for (const f of ['landscape', 'portrait', 'square']) {
  for (const kind of ['grid', 'speaker', 'solo', 'split', 'pip', 'screen']) {
    for (const seats of [two, three, shared, [two[0]]]) {
      const r = L.seatRects(seats, { kind, focus: 'p2' }, f);
      if (!(r.length === seats.length && r.every(inside) && r.some((x) => area(x) > 0))) t(`${f} ${kind} ${seats.length}: tiles inside the canvas`, false, JSON.stringify(r));
    }
  }
  t(`${f}: every kind keeps every tile inside the canvas`, true);
  const grid = L.seatRects(two, { kind: 'grid' }, f);
  t(`${f} grid: two equal tiles that do not touch`, near(area(grid[0]), area(grid[1])) && apart(grid[0], grid[1]));
  const sp = L.seatRects(three, { kind: 'speaker', focus: 'p2' }, f);
  t(`${f} speaker: the focus is the largest, nobody overlaps`, area(sp[1]) > area(sp[0]) * 1.5 && area(sp[0]) > 0 && apart(sp[0], sp[1]) && apart(sp[1], sp[2]));
  const solo = L.seatRects(three, { kind: 'solo', focus: 'p3' }, f);
  t(`${f} solo: only the focus`, area(solo[2]) > 0 && area(solo[0]) === 0 && area(solo[1]) === 0);
  const split = L.seatRects(two, { kind: 'split', focus: 'p2' }, f);
  t(`${f} split: two equal strips, the focus first`, near(area(split[0]), area(split[1])) && apart(split[0], split[1]) && (split[1].x < split[0].x || split[1].y < split[0].y));
  t(`${f} split: columns on a wide canvas, rows otherwise`, f === 'landscape' ? split[0].y === split[1].y : split[0].x === split[1].x, `shape ${shape(split[0], f).toFixed(2)}`);
  const pip = L.seatRects(three, { kind: 'pip', focus: 'p1' }, f);
  t(`${f} pip: one large, the others small insets on top of it`, area(pip[0]) > area(pip[1]) * 8 && near(area(pip[1]), area(pip[2])) && pip[1].z === 1 && !pip[0].z && !apart(pip[0], pip[1]) && apart(pip[1], pip[2]));
  t(`${f} pip: insets sit along the bottom, from the right`, pip[1].x > pip[2].x && near(pip[1].y, pip[2].y) && pip[1].y + pip[1].h < pip[0].y + pip[0].h && pip[1].x + pip[1].w < pip[0].x + pip[0].w);
  const pipScreen = L.seatRects(shared, { kind: 'pip', focus: 'p1' }, f);
  t(`${f} pip: a shared screen that is not the large picture is left out`, area(pipScreen[2]) === 0 && area(pipScreen[1]) > 0);
  const sc = L.seatRects(shared, { kind: 'screen' }, f);
  t(`${f} screen: the shared screen is the largest, people beside or under it`, area(sc[2]) > area(sc[0]) * 1.5 && area(sc[0]) > 0 && apart(sc[2], sc[0]) && apart(sc[2], sc[1]) && apart(sc[0], sc[1]));
  if (f !== 'landscape') t(`${f} screen: the screen is a 16:9 band on top`, near(shape(sc[2], f), 16 / 9, 0.02) && sc[2].y < sc[0].y);
  const noScreen = L.seatRects(two, { kind: 'screen', focus: 'p2' }, f);
  t(`${f} screen with nobody sharing: the focus person is large`, area(noScreen[1]) > area(noScreen[0]) && area(noScreen[0]) > 0);
}
t('pip: more people than fit in a row are left out, never drawn off the canvas', L.seatRects(Array.from({ length: 9 }, (_, i) => ({ id: `x${i}`, personId: `p${i}`, kind: 'camera' })), { kind: 'pip' }, 'portrait').filter((r) => area(r) > 0).length === 4);

// ---- anchoring
const CUT = doc([[0, 10], [20, 30], [50, 60]]);
const MIXED = doc([[50, 60], [0, 10], [20, 30]]);
const P = (ps) => ps.map((p) => `${+p.from.toFixed(3)}-${+p.to.toFixed(3)}`).join(' ');
t('pieces: a span inside one clip', P(A.pieces(CUT, 22, 26)) === '12-16');
t('pieces: a span across a cut is one shorter piece', P(A.pieces(CUT, 5, 25)) === '5-15');
t('pieces: a span that was all cut leaves nothing', A.pieces(CUT, 12, 18).length === 0);
t('pieces: clips out of take order give separate pieces', P(A.pieces(MIXED, 5, 55)) === '0-5 15-30');
t('an end edge on a boundary belongs to the clip ending there', near(A.sourceEndAt(CUT, 10), 10) && near(D.editedToSource(CUT, 10), 20) && near(A.sourceEndAt(CUT, 30), 60) && near(A.sourceEndAt(CUT, 12), 22));
const R = (rs) => rs.map((r) => `${r.start}-${r.end}`).join(' ');
t('source ranges: across a cut it is one span covering the cut', R(A.sourceRanges(CUT, 5, 15)) === '5-25');
t('source ranges: out of take order they stay apart', R(A.sourceRanges(MIXED, 5, 15)) === '55-60 0-5');

// ---- layout sections over time
const S = (d) => Y.sections(d, DUR).map((s) => `${s.start}-${s.end}:${s.kind}${s.focus ? '/' + s.focus : ''}`).join(' ');
const a1 = Y.setLayoutRange(WHOLE, 30, DUR, { kind: 'solo', focus: 'p1' }, DUR);
t('from the playhead on', S(a1) === '0-30:grid 30-100:solo/p1');
const a2 = Y.setLayoutRange(a1, 10, 20, { kind: 'pip', focus: 'p2' }, DUR);
t('a range: what was there carries on after it', S(a2) === '0-10:grid 10-20:pip/p2 20-30:grid 30-100:solo/p1');
t('a range over several sections replaces them', S(Y.setLayoutRange(a2, 5, 50, { kind: 'split' }, DUR)) === '0-5:grid 5-50:split 50-100:solo/p1');
t('the same layout again changes nothing', Y.setLayoutRange(a2, 12, 18, { kind: 'pip', focus: 'p2' }, DUR) === null);
t('neighbours showing the same thing join', S(Y.setLayoutRange(a2, 10, 20, { kind: 'grid' }, DUR)) === '0-30:grid 30-100:solo/p1');
t('the whole edit', S(Y.setLayoutAll(a2, { kind: 'speaker', focus: 'p2' })) === '0-100:speaker/p2');
const mid = Y.sections(a2, DUR)[1];
t('change one section', S(Y.setSection(a2, mid.id, { kind: 'solo', focus: 'p2' })) === '0-10:grid 10-20:solo/p2 20-30:grid 30-100:solo/p1');
t('drag a boundary', S(Y.moveBoundary(a2, mid.id, 14, DUR)) === '0-14:grid 14-20:pip/p2 20-30:grid 30-100:solo/p1');
t('a boundary stops at its neighbours', S(Y.moveBoundary(a2, mid.id, 99, DUR)) === '0-19.8:grid 19.8-20:pip/p2 20-30:grid 30-100:solo/p1' && S(Y.moveBoundary(a2, mid.id, -5, DUR)).startsWith('0-0.2:grid 0.2-20:pip/p2'));
t('the first section has no boundary to drag', Y.moveBoundary(a2, Y.sections(a2, DUR)[0].id, 5, DUR) === null);
t('delete merges into the one before', S(Y.removeSection(a2, mid.id)) === '0-30:grid 30-100:solo/p1');
t('delete the first: the next one starts the take', S(Y.removeSection(a1, Y.sections(a1, DUR)[0].id)) === '0-100:solo/p1');
t('the only section cannot be deleted', Y.removeSection(WHOLE, 'l0') === null);
t('a range of edited time lands on the right part of the take', S(Y.setLayoutEdited(CUT, 12, 16, { kind: 'solo', focus: 'p1' }, DUR)) === '0-22:grid 22-26:solo/p1 26-100:grid');
t('a range across a cut covers the cut too', S(Y.setLayoutEdited(CUT, 5, 15, { kind: 'split' }, DUR)) === '0-5:grid 5-25:split 25-100:grid');
const lay = Y.setLayoutRange(WHOLE, 40, 60, { kind: 'solo', focus: 'p1' }, DUR);
const cutBefore = D.deleteRange(lay, 10, 20);
t('a section follows the content when a cut is made before it', P(Y.sectionPieces(cutBefore, Y.sections(cutBefore, DUR)[1])) === '30-50' && D.layoutAt(cutBefore, D.editedToSource(cutBefore, 35)).kind === 'solo');
t('untidy entries are put right', S({ ...WHOLE, layouts: [{ id: 'b', at: 50, kind: 'solo' }, { id: 'a', at: 5, kind: 'grid' }, { id: 'c', at: 50, kind: 'split' }, { id: 'd', at: 70, kind: 'split' }] }) === '0-50:grid 50-100:split');
t('ids stay unique and short', new Set(a2.layouts.map((l) => l.id)).size === a2.layouts.length && a2.layouts.every((l) => /^[\w-]{1,40}$/.test(l.id)));

// ---- scenes borrowed from the person's setups
const M = await import('../scenes.ts');
const sc = (id, layers) => ({ id, name: id, layers: layers.map((l) => ({ id: l[0], type: l[1], props: l[2] ?? {} })) });
const merged = M.mergeScenes([
  { id: 'aaaaaaaaaaaaaaaa11111111', name: 'Main', scenes: [sc('live', [['logo', 'image'], ['in', 'scene', { sceneId: 'frame' }]]), sc('frame', [['logo', 'image']])] },
  { id: 'bbbbbbbbbbbbbbbb22222222', name: 'Second', scenes: [sc('live', [['logo', 'image'], ['in', 'scene', { sceneId: 'frame' }]]), sc('frame', [['t2', 'text']])] },
]);
const allLayers = merged.flatMap((s) => s.layers);
t('scenes of several setups: every scene and layer id is unique', new Set(merged.map((s) => s.id)).size === 4 && new Set(allLayers.map((l) => l.id)).size === allLayers.length);
t('the first setup keeps its own scene ids; a repeat is renamed within what the server accepts', merged[0].id === 'live' && merged[1].id === 'frame' && merged.every((s) => /^[\w-]{1,40}$/.test(s.id)));
t('a Scene source still points at the scene of its own setup', merged[0].layers[1].props.sceneId === merged[1].id && merged[2].layers[1].props.sceneId === merged[3].id && merged[3].id !== 'frame');
t('with several setups a scene is named with its setup', merged[2].name === 'live · Second');

// ---- overlays
const layer = (more = {}) => ({ id: 'x', type: 'text', name: 'Title', x: 5, y: 80, w: 50, h: 10, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: false, props: { text: 'Hi' }, ...more });
const added = O.addOverlay(WHOLE, layer(), 40, 5, DUR);
const ov = (d) => d.overlays.find((o) => o.id === added.id);
t('added at the playhead for its length', ov(added.doc).start === 40 && ov(added.doc).end === 45 && ov(added.doc).layer.id === added.id);
t('on screen only inside its span', O.overlaysAt(added.doc, 39.9).length === 0 && O.overlaysAt(added.doc, 40).length === 1 && O.overlaysAt(added.doc, 44.9).length === 1 && O.overlaysAt(added.doc, 45).length === 0);
const before = D.deleteRange(added.doc, 10, 20);
t('a cut before it: it follows the content (10 s earlier, same length)', P(O.overlayPieces(before, ov(before))) === '30-35' && O.overlaysAt(before, 32).length === 1 && O.overlaysAt(before, 41).length === 0);
const through = D.deleteRange(added.doc, 38, 42);
t('a cut through its start: it is shorter', P(O.overlayPieces(through, ov(through))) === '38-41' && ov(through).start === 40 && ov(through).end === 45);
const inner = D.deleteRange(added.doc, 41, 43);
t('a cut inside it: one shorter block', P(O.overlayPieces(inner, ov(inner))) === '40-43');
const gone = D.deleteRange(added.doc, 39, 46);
t('a cut over all of it: hidden, not lost', O.overlayPieces(gone, ov(gone)).length === 0 && gone.overlays.length === 1 && O.overlaysAt(gone, 39).length === 0);
const back = D.restoreSection(gone, 39, 46);
t('bringing the cut back shows it again, where it was', P(O.overlayPieces(back, ov(back))) === '40-45' && O.overlaysAt(back, 42).length === 1);
t('the overlay clock counts only what is kept', near(O.overlayClock(inner, ov(inner), 42), 2) && near(O.overlayClock(added.doc, ov(added.doc), 44), 4) && O.overlayClock(added.doc, ov(added.doc), 50) === null);
t('the overlay clock does not jump at a cut under a video', near(O.overlayClock(inner, ov(inner), 40.999), 0.999) && near(O.overlayClock(inner, ov(inner), 41.001), 1.001));
t('the last moment of the edit still shows an overlay that runs to the end', O.overlaysAt(O.addOverlay(WHOLE, layer(), 95, 5, DUR).doc, 100).length === 1);
const moved = O.moveOverlay(before, added.id, 50, DUR);
t('move in the timeline: edited time in, source time stored', ov(moved).start === 60 && ov(moved).end === 65 && P(O.overlayPieces(moved, ov(moved))) === '50-55');
t('move across a cut keeps the length seen', P(O.overlayPieces(O.moveOverlay(before, added.id, 8, DUR), ov(O.moveOverlay(before, added.id, 8, DUR)))) === '8-13');
t('a move stops at the end of the edit', P(O.overlayPieces(O.moveOverlay(added.doc, added.id, 999, DUR), ov(O.moveOverlay(added.doc, added.id, 999, DUR)))) === '95-100');
const trimmed = O.trimOverlay(added.doc, added.id, 'end', 60);
t('trim the end later', ov(trimmed).end === 60 && ov(trimmed).start === 40);
t('trim the start', ov(O.trimOverlay(added.doc, added.id, 'start', 42)).start === 42);
t('an end cannot pass its start', ov(O.trimOverlay(added.doc, added.id, 'end', 10)).end === 40.05);
const onCut = O.addOverlay(CUT, layer(), 5, 2, DUR);
t('an end dropped on a cut boundary lands before the cut, not after it', O.trimOverlay(onCut.doc, onCut.id, 'end', 10).overlays[0].end === 10);
const whole = O.setOverlaySpan(added.doc, added.id, 0, DUR, DUR);
t('the whole edit', O.isWholeEdit(ov(whole), DUR) && !O.isWholeEdit(ov(added.doc), DUR) && P(O.overlayPieces(D.deleteRange(whole, 10, 20), ov(whole))) === '0-90');
t('change the layer keeps its other settings', ov(O.patchOverlay(added.doc, added.id, { x: 9, props: { size: 4 } })).layer.props.text === 'Hi' && ov(O.patchOverlay(added.doc, added.id, { x: 9 })).layer.x === 9 && O.patchOverlay(added.doc, added.id, { x: 5 }) === null);
const copy = O.copyOverlay(added.doc, ov(added.doc), DUR);
t('duplicate: same time, new id, a little offset', copy.doc.overlays.length === 2 && copy.id !== added.id && copy.doc.overlays[1].start === 40 && copy.doc.overlays[1].layer.x === 7 && copy.doc.overlays[1].layer.id === copy.id);
t('paste at the playhead keeps the length', O.copyOverlay(added.doc, ov(added.doc), DUR, 70).doc.overlays[1].start === 70 && O.copyOverlay(added.doc, ov(added.doc), DUR, 70).doc.overlays[1].end === 75);
const order = (d) => d.overlays.map((o) => o.id === added.id ? 'A' : 'B').join('');
t('order: send back, bring forward', order(copy.doc) === 'AB' && order(O.reorderOverlay(copy.doc, added.id, 'front')) === 'BA' && order(O.reorderOverlay(copy.doc, copy.id, 'backward')) === 'BA' && O.reorderOverlay(copy.doc, added.id, 'back') === null);
t('delete', O.removeOverlay(copy.doc, added.id).overlays.length === 1 && O.removeOverlay(copy.doc, 'nope') === null);
t('out of take order: added inside the clip it began in', (() => { const m = O.addOverlay(MIXED, layer(), 8, 5, DUR); return m.doc.overlays[0].start === 58 && m.doc.overlays[0].end === 60; })());
const lanes = O.laneOf([{ id: 'a', from: 0, to: 10 }, { id: 'b', from: 5, to: 15 }, { id: 'c', from: 12, to: 20 }]);
t('lanes: blocks sharing a moment sit on different rows, the top-most first', lanes.count === 2 && lanes.lanes.get('c') === 0 && lanes.lanes.get('b') === 1 && lanes.lanes.get('a') === 0);
const third = layer({ x: 4, y: 76, w: 40, h: 14 });
const tall = O.refitLayer(third, 'landscape', 'portrait');
t('another canvas: same width share and pixel shape, same middle', tall.x === 4 && tall.w === 40 && near((tall.w * 1080) / (tall.h * 1920), (40 * 1920) / (14 * 1080), 0.01) && near(tall.y + tall.h / 2, 83, 0.01));
t('another canvas and back is where it started', near(O.refitLayer(tall, 'portrait', 'landscape').y, 76, 0.01) && near(O.refitLayer(tall, 'portrait', 'landscape').h, 14, 0.01));
t('a full-canvas layer stays full', O.refitLayer(layer({ x: 0, y: 0, w: 100, h: 100 }), 'landscape', 'square').h === 100);
t('changing the canvas re-places every overlay', O.withFormat(added.doc, 'portrait').format === 'portrait' && O.withFormat(added.doc, 'portrait').overlays[0].layer.h < 10 && O.withFormat(added.doc, 'landscape') === added.doc);

console.log(fail ? `\n${fail} FAILED` : '\nALL PASS');
process.exit(fail ? 1 : 0);
