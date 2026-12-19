// Run: node --experimental-strip-types lib/edit/__checks__/mask.check.mjs
// Shape masks in the editor (lib/edit/shapeMask.ts, pictureOps.ts; components/tape/edit/mask/dragMask.ts):
// a picture keeps its mask the way the server cleans it and Reset gives back the same document; a screen keeps one
// (unlike a background, a mask is not camera only); dragging moves and sizes the shape inside its limits; the levels
// are solid inside, clear outside and about half way on the edge.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const M = await import('../shapeMask.ts');
const O = await import('../pictureOps.ts');
const { dragMask } = await import('../../../components/tape/edit/mask/dragMask.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const P = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const doc = { v: 1, format: 'landscape', clips: [{ id: 'k0', start: 0, end: 10 }], people: {}, layouts: [{ id: 'l0', at: 0, kind: 'solo' }], overlays: [], sounds: [], captions: { on: false, style: 'default' }, audio: { loudness: '-16' } };

const withMask = O.setPicture(doc, P, 'screen', { mask: { shape: 'rounded', x: 0.1, y: 0.1, w: 0.5, h: 0.5, feather: 0.9, radius: 0.2, junk: 1 } });
t('a screen keeps a clamped mask', JSON.stringify(withMask.people[P].screen?.mask) === JSON.stringify({ shape: 'rounded', x: 0.1, y: 0.1, w: 0.5, h: 0.5, feather: 0.5, radius: 0.2 }), JSON.stringify(withMask.people[P].screen));
t('Reset gives back the document', JSON.stringify(O.setPicture(withMask, P, 'screen', {})) === JSON.stringify(doc));
t('an unknown shape is no mask', O.cleanPicture({ mask: { shape: 'star' } }) === undefined);

const g = M.maskGeometry({ shape: 'rect', x: 0.25, y: 0.25, w: 0.5, h: 0.5, feather: 0 }, 100, 100);
t('levels: solid inside, clear outside', M.maskLevel(g, 50, 50) === 255 && M.maskLevel(g, 5, 5) === 0);
const edge = M.maskLevel(M.maskGeometry({ shape: 'ellipse', x: 0, y: 0, w: 1, h: 1, feather: 0.2 }, 200, 100), 0, 50);
t('soft edge: about half way on the shape\'s edge', edge > 100 && edge < 160, String(edge));
const inv = M.maskGeometry({ shape: 'ellipse', x: 0, y: 0, w: 1, h: 1, feather: 0, invert: true }, 100, 100);
t('inverted: clear in the middle, solid in the corner', M.maskLevel(inv, 50, 50) === 0 && M.maskLevel(inv, 0, 0) === 255);

const o = { shape: 'ellipse', x: 0.2, y: 0.2, w: 0.4, h: 0.4, feather: 0 };
const moved = dragMask({ kind: 'move', orig: o }, 0.1, -0.05, false);
t('drag inside moves it', moved.x === 0.3 && moved.y === 0.15 && moved.w === 0.4, JSON.stringify(moved));
const se = dragMask({ kind: 'se', orig: o }, 0.1, 0.2, false);
t('the south-east corner sizes it from the top-left', se.x === 0.2 && se.w === 0.5 && se.h === 0.6, JSON.stringify(se));
const nw = dragMask({ kind: 'nw', orig: o }, 0.1, 0.1, false);
t('the north-west corner keeps the far corner', nw.x === 0.3 && nw.w === 0.3, JSON.stringify(nw));
const tiny = dragMask({ kind: 'se', orig: o }, -1, -1, false);
t('never smaller than the minimum', tiny.w === M.MASK_LIMITS.size[0] && tiny.h === M.MASK_LIMITS.size[0]);
const kept = dragMask({ kind: 'se', orig: o }, 0.2, 0, true);
t('Shift keeps its proportions', kept.w === kept.h && kept.w === 0.6, JSON.stringify(kept));
if (fail) { console.log(`${fail} failed`); process.exit(1); }
