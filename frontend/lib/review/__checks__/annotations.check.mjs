// Run: node --experimental-strip-types lib/review/__checks__/annotations.check.mjs
// Drawing on the frame (lib/review/annotations.ts, tracker collab-frame-annotations):
// pointer positions become frame fractions inside 0..1, freehand lines are
// thinned to the server's cap with both ends kept, the draw store adds, undoes,
// caps and resets shapes, an opened comment's drawing shows and hides, and the
// arrow head and pen path are drawn in the box's pixels, and the picture's
// rendered rectangle inside a letterboxed player follows its natural size and object-fit.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const A = await import('../annotations.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };

const rect = { left: 100, top: 50, width: 400, height: 200 };
t('a point becomes frame fractions', JSON.stringify(A.toFrame(300, 150, rect)) === '[0.5,0.5]');
t('outside the frame is clamped', JSON.stringify(A.toFrame(0, 999, rect)) === '[0,1]');

const long = Array.from({ length: 1000 }, (_, i) => [i / 999, 0.5]).flat();
const thin = A.thin(long);
t('a long line is thinned to the cap', thin.length === 2 * A.MAX_PEN_POINTS, String(thin.length));
t('both ends are kept', thin[0] === 0 && thin[thin.length - 2] === 1);
t('a short line is untouched', A.thin([0, 0, 1, 1]).length === 4);

A.draw.start();
A.draw.add({ t: 'box', c: 'red', p: [0, 0, 1, 1] });
A.draw.add({ t: 'arrow', c: 'lime', p: [0, 0, 0.5, 0.5] });
A.draw.undo();
t('add and undo', A.draw.get().shapes.length === 1 && A.draw.get().drawing);
for (let i = 0; i < 30; i++) A.draw.add({ t: 'box', c: 'red', p: [0, 0, 1, 1] });
t('capped at the server limit', A.draw.get().shapes.length === A.MAX_SHAPES);
A.draw.reset();
t('reset after sending', A.draw.get().shapes.length === 0 && !A.draw.get().drawing);
A.draw.show([{ t: 'pen', c: 'blue', p: [0, 0, 1, 1] }]);
t('an opened comment shows its drawing', A.draw.get().shown?.length === 1);
A.draw.hide();
t('playing hides it', A.draw.get().shown === null);
A.draw.show(undefined);
t('a comment without a drawing shows nothing', A.draw.get().shown === null);

t('pen path in pixels', A.penPath([0, 0, 0.5, 1], 200, 100) === 'M0,0 L100,100');
t('arrow head ends at the tip', A.arrowHead([0, 0, 1, 0], 100, 100).includes('L100,0'));
t('every colour has a hex', Object.values(A.COLOURS).every((c) => /^#[0-9A-F]{6}$/i.test(c)));

// ---- the picture inside a letterboxed player (contentRect)
const R = (r) => [r.left, r.top, r.width, r.height].map((n) => Math.round(n * 100) / 100).join(',');
t('16:9 in 16:9 fills the box', R(A.contentRect(1600, 900, 1920, 1080)) === '0,0,1600,900');
t('9:16 in 16:9: pillarboxed, centred', R(A.contentRect(1600, 900, 1080, 1920)) === '546.88,0,506.25,900', R(A.contentRect(1600, 900, 1080, 1920)));
t('4:3 in 16:9: pillarboxed', R(A.contentRect(1600, 900, 640, 480)) === '200,0,1200,900');
t('21:9 in 16:9: letterboxed top and bottom', R(A.contentRect(1600, 900, 2560, 1080)) === '0,112.5,1600,675', R(A.contentRect(1600, 900, 2560, 1080)));
t('cover crops (rect larger than the box)', R(A.contentRect(1600, 900, 640, 480, 'cover')) === '0,-150,1600,1200');
t('fill stretches to the box', R(A.contentRect(1600, 900, 640, 480, 'fill')) === '0,0,1600,900');
t('none keeps natural size centred', R(A.contentRect(1600, 900, 640, 480, 'none')) === '480,210,640,480');
t('scale-down never grows a small file', R(A.contentRect(1600, 900, 640, 480, 'scale-down')) === '480,210,640,480');
t('unknown natural size: the whole box', R(A.contentRect(1600, 900, 0, 0)) === '0,0,1600,900');
const r = A.contentRect(1600, 900, 1080, 1920);
const p = A.toFrame(r.left + r.width / 2, r.top, { left: r.left, top: r.top, width: r.width, height: r.height });
t('a click at the top middle of the picture is (0.5, 0) on the frame', JSON.stringify(p) === '[0.5,0]');

console.log(fail ? `${fail} failed` : 'all passed');
process.exit(fail ? 1 : 0);
