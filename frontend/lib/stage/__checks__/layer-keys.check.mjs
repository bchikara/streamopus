// Run: node --experimental-strip-types lib/stage/__checks__/layer-keys.check.mjs
// Stage layer keys (lib/stage/layerKeys.ts): a layer showing live media is keyed by what it shows, so a scene
// edit or a cut to another scene keeps its <video>/<iframe> (owner bug 2026-12-20, scene edits reloaded the stage).
import { layerKeys } from '../layerKeys.ts';
let fail = 0;
const t = (name, got, want) => { const g = JSON.stringify(got), w = JSON.stringify(want); if (g !== w) { fail++; console.log('FAIL', name, 'got', g, 'want', w); } else console.log('ok  ', name); };
const L = (id, type, props = {}) => ({ id, type, name: id, x: 0, y: 0, w: 10, h: 10, visible: true, props });
const sk = (l) => (l.type === 'camera' && l.props.deviceId ? `camera:${l.props.deviceId}` : l.type === 'display' ? 'display' : null);

const a = [L('bg', 'color'), L('g1', 'grid'), L('c1', 'camera', { deviceId: 'cam-1' }), L('s1', 'screen'), L('w1', 'web', { url: 'https://x.test/' }), L('t1', 'text')];
const b = [L('bg2', 'color'), L('t9', 'text'), L('g7', 'grid'), L('c7', 'camera', { deviceId: 'cam-1' }), L('s7', 'screen'), L('w7', 'web', { url: 'https://x.test/' })];
const ka = layerKeys(a, sk), kb = layerKeys(b, sk);
t('scene A keys', ka, ['id:bg', 'people', 'src:camera:cam-1', 'screen:0', 'web:https://x.test/:', 'id:t1']);
t('the same camera, grid, screen and page keep their keys on another scene', ['people', 'src:camera:cam-1', 'screen:0', 'web:https://x.test/:'].every((k) => ka.includes(k) && kb.includes(k)), true);
t('plain layers keep their own ids', kb.filter((k) => k.startsWith('id:')), ['id:bg2', 'id:t9']);
t('moving or resizing never changes a key', layerKeys(a.map((l) => ({ ...l, x: 40, w: 50 })), sk), ka);
t('another camera device is another source', layerKeys([L('c1', 'camera', { deviceId: 'cam-2' })], sk), ['src:camera:cam-2']);
t('the same camera twice stays unique', layerKeys([L('c1', 'camera', { deviceId: 'cam-1' }), L('c2', 'camera', { deviceId: 'cam-1' })], sk), ['src:camera:cam-1', 'src:camera:cam-1#2']);
t('a second shared screen is its own share', layerKeys([L('s1', 'screen'), L('s2', 'screen', { pick: 1 })], sk), ['screen:0', 'screen:1']);
t('a camera with no device yet is keyed by id', layerKeys([L('c1', 'camera')], sk), ['id:c1']);
t('person slots by who they show', layerKeys([L('p1', 'person', { bind: 'host' }), L('p2', 'person', { bind: 'guest-1' })], sk), ['person:host', 'person:guest-1']);
t('a page with another address is another page', layerKeys([L('w1', 'web', { url: 'https://y.test/' })], sk), ['web:https://y.test/:']);

if (fail) { console.log(`${fail} failed`); process.exit(1); }
