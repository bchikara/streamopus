// Run: node --experimental-strip-types lib/stage/__checks__/annotation.check.mjs
// Drawing on slides (lib/stage/annotation.ts) and presenting them (lib/stage/presenter.ts): pointer
// positions become canvas fractions clamped to 0..1; a point on a slide lands on the canvas through
// the deck's box; the batcher holds points for BATCH_MS, skips tiny moves, keeps one stroke id per
// stroke, sends only the latest spotlight, and laser points carry their time; the reducer continues
// strokes, clears, and keeps or drops strokes on a slide change; the laser trail fades out over
// LASER_FADE_MS and disappears after it; who may advance slides; the presenter clock text.
const A = await import('../annotation.ts');
const P = await import('../presenter.ts');
let fail = 0;
let n = 0;
const t = (name, ok, extra = '') => { n++; if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + JSON.stringify(extra) : '')); };
const near = (a, b, e = 1e-6) => typeof a === 'number' && Math.abs(a - b) < e;

// Normalization
const box = { left: 100, top: 50, width: 800, height: 450 };
t('centre is 0.5, 0.5', JSON.stringify(A.normalizePoint(500, 275, box)) === '[0.5,0.5]');
t('outside clamps to the edge', JSON.stringify(A.normalizePoint(0, 9999, box)) === '[0,1]');
t('rounded to 4 places', A.normalizePoint(101, 50, box)[0] === 0.0013);
t('empty box is safe', JSON.stringify(A.normalizePoint(5, 5, { left: 0, top: 0, width: 0, height: 0 })) === '[0,0]');
t('slide point to canvas through the deck box', JSON.stringify(A.layerToCanvas(0.5, 0.5, { x: 50, y: 0, w: 50, h: 100 })) === '[0.75,0.5]');
t('nested deck box composes', JSON.stringify(P.within({ x: 50, y: 50, w: 50, h: 50 }, { x: 0, y: 0, w: 100, h: 50 })) === JSON.stringify({ x: 50, y: 50, w: 50, h: 25 }));

// Batching
const b = new A.PointBatcher(50);
b.stroke('s1', 'pen', 'lime', 0.1, 0.1);
t('tiny move skipped', b.stroke('s1', 'pen', 'lime', 0.1005, 0.1) === false);
b.stroke('s1', 'pen', 'lime', 0.2, 0.2);
let ops = b.take(1000);
t('first batch goes at once', ops && ops.length === 1 && ops[0].t === 'stroke' && ops[0].pts.length === 4, ops);
b.stroke('s1', 'pen', 'lime', 0.3, 0.3);
t('held inside the window', b.take(1020) === null);
ops = b.take(1050);
t('sent when the window closes, same stroke id', ops && ops[0].id === 's1' && ops[0].pts.join() === '0.3,0.3');
t('nothing pending: nothing sent', b.take(2000) === null);
b.push({ t: 'spot', x: 0.1, y: 0.1, r: 0.1 });
b.push({ t: 'spot', x: 0.2, y: 0.2, r: 0.1 });
b.push({ t: 'clear' });
ops = b.take(3000);
t('only the latest spotlight', ops.filter((o) => o.t === 'spot').length === 1 && ops.find((o) => o.t === 'spot').x === 0.2 && ops.some((o) => o.t === 'clear'));
b.laserAt(0.5, 0.5, 4000);
b.laserAt(0.6, 0.6, 4030);
b.stroke('s2', 'highlighter', 'red', 0.4, 0.4);
t('force sends inside the window', b.take(3010, true) !== null);
b.laserAt(0.7, 0.7, 5000);
b.laserAt(0.8, 0.8, 5040);
ops = b.take(6000);
t('laser ms from batch start', ops[0].t === 'laser' && ops[0].pts.join() === '0.7,0.7,0,0.8,0.8,40', ops);
const big = new A.PointBatcher(50);
for (let i = 0; i < 600; i++) big.stroke('long', 'pen', 'white', (i % 2) * 0.5, i / 600);
ops = big.take(0);
t('a long stroke splits into ops of one id, none over the cap', ops.length > 1 && ops.every((o) => o.id === 'long' && o.pts.length <= A.MAX_POINTS_PER_OP * 2));

// Reducer and slide change
let s = A.applyOps(A.EMPTY_ANNOT, [{ t: 'stroke', id: 'a', tool: 'pen', color: 'red', pts: [0.1, 0.1] }, { t: 'stroke', id: 'a', tool: 'pen', color: 'red', pts: [0.2, 0.2] }], 0);
t('stroke continues by id', s.strokes.length === 1 && s.strokes[0].pts.length === 4);
s = A.applyOps(s, [{ t: 'spot', x: 0.5, y: 0.5, r: 0.2 }], 0);
t('slide change clears strokes, keeps spotlight', A.clearOnSlideChange(s).strokes.length === 0 && A.clearOnSlideChange(s).spot.r === 0.2);
const kept = A.applyOps(s, [{ t: 'keep', on: true }], 0);
t('keep on: strokes stay', A.clearOnSlideChange(kept).strokes.length === 1);
t('server ops for a slide change (clear + spot) end the same', (() => { const x = A.applyOps(s, [{ t: 'clear' }, { t: 'spot', x: 0.5, y: 0.5, r: 0.2 }], 0); return x.strokes.length === 0 && x.spot.r === 0.2; })());
t('server state read without laser', A.fromServer({ strokes: [{ id: 'q', tool: 'pen', color: 'lime', pts: [0, 0] }, null], spot: null, keep: true }).strokes.length === 1 && A.fromServer('x').strokes.length === 0);
t('path for a dot and a line', A.pathOf([0.5, 0.5], 100, 100) === 'M50.0 50.0l0.01 0' && A.pathOf([0, 0, 1, 1], 10, 10) === 'M0.0 0.0L10.0 10.0');

// Laser fade timing
const pts = A.laserPoints([0.1, 0.1, 0, 0.2, 0.2, 100], 1000);
t('batch laser stamped on the local clock, last = now', pts[0].at === 900 && pts[1].at === 1000);
const at = (ms) => A.laserTrail([{ x: 0, y: 0, at: 0 }], ms);
t('new point fully visible', at(0)[0].alpha === 1);
t('half faded at half the time', near(at(A.LASER_FADE_MS / 2)[0].alpha, 0.5));
t('gone at LASER_FADE_MS', at(A.LASER_FADE_MS).length === 0 && at(A.LASER_FADE_MS + 1).length === 0);
t('just before the end, nearly gone', at(A.LASER_FADE_MS - 7)[0].alpha < 0.02);
let ls = A.applyOps(A.EMPTY_ANNOT, [{ t: 'laser', pts: [0.1, 0.1, 0] }], 0);
ls = A.applyOps(ls, [{ t: 'laser', pts: [0.2, 0.2, 0] }], A.LASER_FADE_MS + 10);
t('expired laser points dropped as new ones arrive', ls.laser.length === 1 && ls.laser[0].x === 0.2);
t('clear drops the laser too', A.applyOps(ls, [{ t: 'clear' }], 0).laser.length === 0);

// Presenter permissions and clock
const st = { hostId: 'h', producers: ['p'], presenters: ['g'] };
t('host, producer, named guest may advance', P.maySlide(st, 'h') && P.maySlide(st, 'p') && P.maySlide(st, 'g'));
t('other guest, nobody, no state may not', !P.maySlide(st, 'x') && !P.maySlide(st, '') && !P.maySlide(null, 'h'));
t('old state without presenters', !P.maySlide({ hostId: 'h', producers: [] }, 'g'));
t('clicker keys', P.keyStep('PageDown') === 1 && P.keyStep('PageUp') === -1 && P.keyStep('ArrowRight') === 1 && P.keyStep('a') === 0);
t('step stops at the ends', P.step({ index: 0, srcs: ['a', 'b'] }, -1) === null && P.step({ index: 0, srcs: ['a', 'b'] }, 1) === 1 && P.step({ index: 1, srcs: ['a', 'b'] }, 1) === null);
t('clock text', P.clockText(7000) === '0:07' && P.clockText(750000) === '12:30' && P.clockText(3723000) === '1:02:03' && P.clockText(-5) === '0:00');
const layer = (id, props, over = {}) => ({ id, type: 'slideshow', name: id, x: 10, y: 10, w: 40, h: 40, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: false, props, ...over });
const scene = {
  id: 's', name: 'S', transition: { type: 'cut', ms: 0, src: '', cutAt: 0 },
  layers: [layer('d1', { advance: 'click', srcs: 'a|b|c', index: 9 }), layer('auto', { advance: 'auto', srcs: 'a' }), { ...layer('holder', { sceneId: 'n' }), type: 'scene', x: 50, y: 0, w: 50, h: 100 }],
  nested: [{ id: 'n', name: 'N', transition: { type: 'cut', ms: 0, src: '', cutAt: 0 }, layers: [layer('d2', { advance: 'click', srcs: 'x|y' }, { x: 0, y: 0, w: 100, h: 50 })] }],
};
const decks = P.decksOf(scene);
t('decks: own first, timed skipped, nested placed through its holder', decks.length === 2 && decks[0].layer.id === 'd1' && decks[1].layer.id === 'd2' && decks[1].rect.x === 50 && decks[1].rect.h === 50);
t('deck index clamped', decks[0].index === 2);

console.log(`\n${n - fail}/${n} passed`);
if (fail) process.exit(1);
