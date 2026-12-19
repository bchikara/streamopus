// Standalone check: what a producer without edit rights on the host's setup may change from the
// studio's scene editor (utils/producerSceneRules.ts, security review 2026-12-04), judged on scenes
// cleaned by sanitizeScenes the way the route does.
//
//   run (from backend/):  npx tsx src/utils/__checks__/producer-scenes.check.ts
//
// Allowed: move and resize, show or hide, reorder layers and scenes, reword and recolour, 9:16
// placement, a pack layer marked as edited. Refused: a new web, camera, audio, media or text layer, a
// changed camera device, web link, media file, embed or bind, a new or removed scene or layer, a
// duplicated id, a changed filter, crop, sound or transition, a changed pack piece. Needs nothing running.
import { sanitizeScenes, type Scene } from '../sceneSchema';
import { producerScenesAllowed } from '../producerSceneRules';
import { applySceneOverlay, combinedRev, sceneOverlayOf } from '../sceneOverlay';

let fail = 0;
const t = (name: string, ok: boolean) => { if (!ok) fail++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`); };
const clean = (raw: unknown): Scene[] => { const s = sanitizeScenes(raw); if (typeof s === 'string') throw new Error(s); return s; };
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

const saved = clean([
  { id: 'live', name: 'Live', layers: [
    { id: 'game', type: 'display', name: 'Game', x: 0, y: 0, w: 100, h: 100, props: { fit: 'contain', empty: 'people' } },
    { id: 'cam', type: 'camera', name: 'Cam', x: 70, y: 60, w: 25, h: 30, props: { device: 'Desk cam', deviceId: 'dev-a' } },
    { id: 'title', type: 'text', name: 'Title', x: 5, y: 5, w: 40, h: 8, props: { text: 'Hello', color: '#ffffff' } },
    { id: 'web', type: 'web', name: 'Chat', x: 5, y: 60, w: 20, h: 30, props: { url: 'https://example.com/chat' } },
    { id: 'bar', type: 'widget', name: 'Live bar', x: 1, y: 2, w: 22, h: 6, props: { kind: 'art', art: 'neonVice.bar', title: 'Live', text: '@me' }, pack: { key: 'Live bar' } },
  ] },
  { id: 'brb', name: 'Be right back', layers: [{ id: 'img', type: 'image', name: 'Card', x: 0, y: 0, w: 100, h: 100, props: { src: '/api/setups/assets/a.png' } }] },
]);
const edit = (fn: (s: Scene[]) => void): Scene[] => { const s = copy(saved); fn(s); return clean(s); };
const allowed = (fn: (s: Scene[]) => void) => producerScenesAllowed(saved, edit(fn));
const live = (s: Scene[]) => s[0];
const layer = (s: Scene[], id: string) => live(s).layers.find((l) => l.id === id)!;

t('nothing changed is allowed', producerScenesAllowed(saved, clean(copy(saved))));
t('moving a layer is allowed', allowed((s) => { layer(s, 'cam').x = 10; layer(s, 'cam').y = 12; }));
t('resizing a layer is allowed', allowed((s) => { layer(s, 'title').w = 60; layer(s, 'title').h = 12; }));
t('hiding a layer is allowed', allowed((s) => { layer(s, 'web').visible = false; }));
t('reordering layers and scenes is allowed', allowed((s) => { live(s).layers.reverse(); s.reverse(); }));
t('rewording and recolouring is allowed', allowed((s) => { layer(s, 'title').props.text = 'Welcome'; layer(s, 'title').props.color = '#ff0000'; layer(s, 'bar').props.title = 'On'; }));
t('a 9:16 placement is allowed', allowed((s) => { live(s).vertical = { cam: { x: 10, y: 10, w: 50, h: 20 } }; }));
t('a moved pack layer marked as edited is allowed', allowed((s) => { const b = layer(s, 'bar'); b.x = 3; b.pack = { ...b.pack!, edited: true }; }));

t('adding a web layer is refused', !allowed((s) => { live(s).layers.push({ ...copy(layer(s, 'web')), id: 'web2', props: { url: 'https://evil.example/x' } }); }));
t('adding a text layer is refused', !allowed((s) => { live(s).layers.push({ ...copy(layer(s, 'title')), id: 'new' }); }));
t('adding a camera layer is refused', !allowed((s) => { live(s).layers.push({ ...copy(layer(s, 'cam')), id: 'cam2' }); }));
t('changing the camera device is refused', !allowed((s) => { layer(s, 'cam').props.deviceId = 'dev-b'; }));
t('changing a web link is refused', !allowed((s) => { layer(s, 'web').props.url = 'https://evil.example/x'; }));
t('changing a media file is refused', !allowed((s) => { s[1].layers[0].props.src = '/api/setups/assets/b.png'; }));
t('changing a layer type is refused', !allowed((s) => { layer(s, 'title').type = 'web'; }));
t('changing the pack piece is refused', !allowed((s) => { layer(s, 'bar').props.art = 'neonVice.sign'; }));
t('changing which pack piece the layer is refused', !allowed((s) => { layer(s, 'bar').pack = { key: 'Sign' }; }));
t('turning the sound up is refused', !allowed((s) => { layer(s, 'game').volume = 0.2; }));
t('a crop is refused', !allowed((s) => { layer(s, 'cam').crop = { t: 10, r: 0, b: 0, l: 0 }; }));
t('a new scene is refused', !allowed((s) => { s.push({ ...copy(s[1]), id: 'extra' }); }));
t('removing a scene is refused', !allowed((s) => { s.pop(); }));
t('removing a layer is refused', !allowed((s) => { live(s).layers.pop(); }));
t('a duplicated layer id in place of another is refused', !allowed((s) => { live(s).layers[4] = { ...copy(live(s).layers[3]) }; }));
t('a changed transition is refused', !allowed((s) => { live(s).transition = { type: 'fade', ms: 900, src: '', cutAt: 0 }; }));
t('a renamed scene or new hotkey is refused', !allowed((s) => { live(s).hotkey = '9'; }));

// Session-only edits (studio leftovers #3, utils/sceneOverlay.ts): the patch from the saved scenes to the
// producer's, laid over the setup again, gives the producer's scenes back; a later change to the setup
// itself still comes through; a broken or hostile patch brings nothing new in.
const producer = edit((s) => {
  layer(s, 'cam').x = 10; layer(s, 'web').visible = false; layer(s, 'title').props.text = 'Welcome'; delete layer(s, 'title').props.color;
  const b = layer(s, 'bar'); b.y = 9; b.pack = { ...b.pack!, edited: true };
  live(s).vertical = { cam: { x: 10, y: 10, w: 50, h: 20 } }; live(s).layers.reverse(); s.reverse();
});
const patch = sceneOverlayOf(saved, producer);
t('the patch gives the producer’s scenes back', JSON.stringify(applySceneOverlay(saved, patch)) === JSON.stringify(producer));
t('an unchanged edit makes an empty patch', JSON.stringify(sceneOverlayOf(saved, clean(copy(saved)))) === '{"scenes":{}}');
t('the patch holds only what a producer may change', !JSON.stringify(patch).includes('deviceId') && !JSON.stringify(patch).includes('url'));
const hostLater = edit((s) => { live(s).layers.push({ ...copy(layer(s, 'title')), id: 'host-new', props: { text: 'From the host' } }); layer(s, 'web').props.url = 'https://example.com/new'; });
const later = applySceneOverlay(hostLater, patch);
const laterLive = later.find((s) => s.id === 'live')!;
t('a layer the host adds later still shows', laterLive.layers.some((l) => l.id === 'host-new'));
t('a link the host changes later is the host’s', laterLive.layers.find((l) => l.id === 'web')!.props.url === 'https://example.com/new');
t('the producer’s move is kept over the later setup', laterLive.layers.find((l) => l.id === 'cam')!.x === 10);
const hostile = { scenes: { live: { layers: { cam: { x: 5, words: { deviceId: 'dev-evil', url: 'https://evil.example' }, type: 'web' }, ghost: { x: 1 } }, order: ['ghost', 'cam'] } }, order: ['nope'] };
const forced = applySceneOverlay(saved, hostile).find((s) => s.id === 'live')!;
const cam = forced.layers.find((l) => l.id === 'cam')!;
t('a hostile patch changes only allowed fields', cam.x === 5 && cam.type === 'camera' && cam.props.deviceId === 'dev-a' && !('url' in cam.props) && forced.layers.length === live(saved).layers.length);
t('a broken patch changes nothing', JSON.stringify(applySceneOverlay(saved, 'oops')) === JSON.stringify(saved) && JSON.stringify(applySceneOverlay(saved, { scenes: [1] })) === JSON.stringify(saved));
t('the combined revision changes with either side', combinedRev(3, 0) !== combinedRev(3, 1) && combinedRev(3, 1) !== combinedRev(4, 1));

console.log(fail ? `\n${fail} FAILED` : '\nALL PASS');
process.exit(fail ? 1 : 0);
