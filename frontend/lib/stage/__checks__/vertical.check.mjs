// Run: node --experimental-strip-types lib/stage/__checks__/vertical.check.mjs
import { verticalScene, PORTRAIT_SAFE } from '../vertical.ts';
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const L = (type, x, y, w, h, props = {}) => ({ id: `${type}-${x}-${y}`, type, name: type, x, y, w, h, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: false, props });
const scene = { id: 's', name: 'Live', layers: [
  L('color', 0, 0, 100, 100), L('grid', 1.25, 2.22, 97.5, 95.56), L('screen', 0, 0, 100, 100),
  L('text', 5, 4, 50, 10), L('widget', 5, 80, 60, 12), L('image', 85, 3, 12, 12), L('audio', 2, 88, 14, 8),
] };
const v = verticalScene(scene);
const by = (type) => v.layers.find((l) => l.type === type);
const safeTop = PORTRAIT_SAFE.top, safeBottom = 100 - PORTRAIT_SAFE.bottom;
t('same layers, same ids, same order', v.layers.map((l) => l.id).join() === scene.layers.map((l) => l.id).join());
t('full-canvas background fills the tall canvas', JSON.stringify([by('color').x, by('color').y, by('color').w, by('color').h]) === '[0,0,100,100]');
const g = by('grid');
t('people sit inside the phone-safe box', g.y >= safeTop && g.y + g.h <= safeBottom + 0.01 && g.x > 0 && g.x + g.w < 100, JSON.stringify(g));
const s = by('screen');
t('a full-canvas screen keeps 16:9 as a band', Math.abs((s.w * 1080) / (s.h * 1920) - 16 / 9) < 0.01 && s.y >= safeTop, JSON.stringify(s));
const title = by('text');
t('a title near the top sits just below the top band', title.y >= safeTop && title.y < safeTop + 5, title.y.toFixed(2));
const lower = by('widget');
t('a lower third near the bottom sits just above the bottom band', lower.y + lower.h <= safeBottom + 0.01 && lower.y + lower.h > safeBottom - 5, (lower.y + lower.h).toFixed(2));
t('overlays keep their width share (sizes follow canvas width)', title.w === 50 && lower.w === 60);
t('overlays keep their pixel shape', Math.abs((title.w * 1080) / (title.h * 1920) - (50 * 1920) / (10 * 1080)) < 0.01);
t('audio-only layers untouched', JSON.stringify(by('audio')) === JSON.stringify(scene.layers[6]));
t('landscape scene is not modified', scene.layers[1].y === 2.22);
process.exit(fail ? 1 : 0);
