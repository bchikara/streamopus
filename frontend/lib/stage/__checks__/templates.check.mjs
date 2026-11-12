// Run: node lib/stage/__checks__/templates.check.mjs  (bundles the setups templates module with esbuild first)
import { execSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const out = path.join(root, 'node_modules', '.cue-check', 'templates.mjs');
execSync(`npx --no-install esbuild components/tape/setups/scenes/templates.ts --bundle --platform=node --format=esm --outfile="${out}" --log-level=error`, { cwd: root });
const { cloneScenes, SCENE_TEMPLATES } = await import(out);
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const L = (id, type, props = {}) => ({ id, type, name: id, x: 0, y: 0, w: 10, h: 10, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: false, props });
const saved = [
  { id: 'sA', name: 'Main', hotkey: '1', layers: [L('l1', 'grid'), L('l2', 'scene', { sceneId: 'sB' })], vertical: { l1: { y: 20 }, gone: { y: 1 } }, square: { l2: { x: 5 } } },
  { id: 'sB', name: 'Lower third', layers: [L('l3', 'text', { text: 'Hi', color: '@accent' })] },
];
const a = cloneScenes(saved), b = cloneScenes(saved);
t('every scene and layer gets a fresh id', a.every((s) => !['sA', 'sB'].includes(s.id)) && a.flatMap((s) => s.layers).every((l) => !['l1', 'l2', 'l3'].includes(l.id)));
t('two installs never share ids', a[0].id !== b[0].id && a[0].layers[0].id !== b[0].layers[0].id);
t('a Scene source points at the copied scene', a[0].layers[1].props.sceneId === a[1].id);
t('9:16 and 1:1 placements follow the new layer ids; stale keys dropped', a[0].vertical[a[0].layers[0].id]?.y === 20 && Object.keys(a[0].vertical).length === 1 && a[0].square[a[0].layers[1].id]?.x === 5);
t('hotkeys are not copied (they would clash)', a[0].hotkey === '');
t('brand tokens and props are kept', a[1].layers[0].props.color === '@accent' && a[1].layers[0].props.text === 'Hi');
t('the saved template is untouched', saved[0].id === 'sA' && saved[0].layers[1].props.sceneId === 'sB');
const lowers = SCENE_TEMPLATES.flatMap((x) => x.scenes()).flatMap((s) => s.layers).filter((l) => l.name === 'Lower third');
t('starter lower thirds use brand tokens', lowers.length > 0 && lowers.every((l) => l.props.background === '@accent:ee' && l.props.color === '@background'));
process.exit(fail ? 1 : 0);
