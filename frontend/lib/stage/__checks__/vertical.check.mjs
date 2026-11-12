// Run: node lib/stage/__checks__/vertical.check.mjs  (bundles lib/stage/vertical.ts with esbuild first)
import { execSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const out = path.join(root, 'node_modules', '.cue-check', 'vertical.mjs');
execSync(`npx --no-install esbuild lib/stage/vertical.ts --bundle --platform=node --format=esm --outfile="${out}" --log-level=error`, { cwd: root });
const { verticalScene, PORTRAIT_SAFE, SQUARE_SAFE, fromVertical, fromCanvas, canvasScene, syncFromLandscape, placeLayer } = await import(out);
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

// Hand-placed 9:16 layers (Streamlabs dual output: shared sources, own placement).
{
  const moved = { ...v, layers: v.layers.map((l) => (l.type === 'text' ? { ...l, y: 40, x: 10 } : l)) };
  const saved = fromVertical(scene, moved);
  const tid = scene.layers[3].id;
  t('only the moved layer is stored, only its changed fields', JSON.stringify(Object.keys(saved.vertical ?? {})) === JSON.stringify([tid]) && JSON.stringify(Object.keys(saved.vertical[tid]).sort()) === '["x","y"]', JSON.stringify(saved.vertical));
  t('the landscape scene keeps its own placement', saved.layers[3].y === 4 && saved.layers[3].x === 5);
  const again = verticalScene(saved);
  t('the 9:16 view shows the hand placement', again.layers[3].y === 40 && again.layers[3].x === 10);
  t('untouched layers keep following landscape', JSON.stringify(again.layers[1]) === JSON.stringify(placeLayer(saved.layers[1])));
  const renamed = { ...again, layers: again.layers.map((l) => (l.type === 'text' ? { ...l, props: { text: 'Hello' }, name: 'Title' } : l)) };
  const shared = fromVertical(saved, renamed);
  t('text and name edits on 9:16 change the shared layer', shared.layers[3].name === 'Title' && shared.layers[3].props.text === 'Hello');
  const back = { ...again, layers: again.layers.map((l, i) => (i === 3 ? { ...l, ...placeLayer(saved.layers[3]) } : l)) };
  t('moving it back to the automatic spot drops the override', fromVertical(saved, back).vertical === undefined);
  const hidden = fromVertical(scene, { ...v, layers: v.layers.map((l) => (l.type === 'image' ? { ...l, visible: false } : l)) });
  t('hiding on 9:16 only hides it there', hidden.layers[5].visible === true && verticalScene(hidden).layers[5].visible === false);
  t('Sync from landscape clears every override', syncFromLandscape(saved).vertical === undefined);
}

// Square 1:1 follows the same rules with a small margin, and keeps its own hand placement.
{
  const sq = canvasScene(scene, 'square');
  const g = sq.layers.find((l) => l.type === 'grid');
  t('square: people fill the box inside a small margin', g.y === SQUARE_SAFE.top && g.h === 100 - SQUARE_SAFE.top - SQUARE_SAFE.bottom);
  const band = sq.layers.find((l) => l.type === 'screen');
  t('square: a full screen keeps 16:9 as a band', Math.abs((band.w * 1080) / (band.h * 1080) - 16 / 9) < 0.01, JSON.stringify(band));
  const moved = { ...sq, layers: sq.layers.map((l) => (l.type === 'text' ? { ...l, y: 50 } : l)) };
  const saved = fromCanvas(scene, moved, 'square');
  t('square: a move is stored on `square`, not on `vertical`', saved.square && !saved.vertical && saved.square[scene.layers[3].id].y === 50);
  const both = fromVertical(saved, { ...verticalScene(saved), layers: verticalScene(saved).layers.map((l) => (l.type === 'text' ? { ...l, y: 30 } : l)) });
  t('editing 9:16 keeps the square overrides', both.square?.[scene.layers[3].id]?.y === 50 && both.vertical?.[scene.layers[3].id]?.y === 30);
  t('Sync on square leaves 9:16 alone', !syncFromLandscape(both, 'square').square && syncFromLandscape(both, 'square').vertical);
}
process.exit(fail ? 1 : 0);
