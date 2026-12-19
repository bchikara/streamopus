// Standalone check for overlay links (tracker show-overlay-link): the secret and the graphics-only scene.
//
//   run (from backend/):  npx tsx src/utils/__checks__/overlay-link.check.ts
//
// Asserts: a secret is 43 url-safe characters (256 bits) and never repeats; only that shape reaches the
// database; the stored hash is not the secret and is stable; hashes compare in constant time; each secret
// has its own socket room. The overlay keeps text, widgets, pictures, shapes, web overlays and silent video,
// drops people, the grid, screens, cameras, screen capture, sound sources and full-frame backgrounds,
// mutes what it keeps, filters scene sources the same way, turns a stinger into a fade, and the payload
// built from the stage state carries only on-air show values. Needs nothing running.

import { hashOverlayToken, isOverlayTokenShape, newOverlayToken, overlayRoom, sameHash } from '../overlayToken';
import { graphicsOnly, isGraphicLayer } from '../overlayLayers';
import { overlayFromStage } from '../../services/overlayFeed';
import { DEFAULT_SHOW } from '../showState';
import type { Layer, LayerType, Scene } from '../sceneSchema';
import type { BrandKit } from '../brandSchema';

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};

// Secret
const a = newOverlayToken();
const b = newOverlayToken();
t('secret is 43 url-safe characters', /^[A-Za-z0-9_-]{43}$/.test(a), a.length.toString());
t('secrets never repeat', a !== b && new Set(Array.from({ length: 200 }, newOverlayToken)).size === 200);
t('a real secret has the right shape', isOverlayTokenShape(a));
t('wrong shapes are refused before the database', [undefined, null, 42, '', 'short', `${a}x`, `${a.slice(0, 42)}/`, `${a.slice(0, 42)}$`, { $ne: '' }].every((v) => !isOverlayTokenShape(v)));
t('hash is not the secret and is hex', hashOverlayToken(a) !== a && /^[0-9a-f]{64}$/.test(hashOverlayToken(a)));
t('hash is stable', hashOverlayToken(a) === hashOverlayToken(a));
t('different secrets, different hashes', hashOverlayToken(a) !== hashOverlayToken(b));
t('hashes compare equal only when equal', sameHash(hashOverlayToken(a), hashOverlayToken(a)) && !sameHash(hashOverlayToken(a), hashOverlayToken(b)) && !sameHash('', ''));
t('room is per secret hash', overlayRoom(hashOverlayToken(a)) !== overlayRoom(hashOverlayToken(b)) && overlayRoom('x') === 'overlay:x');

// Graphics only
let n = 0;
const layer = (type: LayerType, over: Partial<Layer> = {}, props: Layer['props'] = {}): Layer => ({
  id: `l${n++}`, type, name: type, x: 10, y: 10, w: 30, h: 20, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0,
  visible: true, locked: false, flipH: false, flipV: false, volume: 1, muted: false, filters: [], props, ...over,
});
const full = { x: 0, y: 0, w: 100, h: 100 };

const kept: LayerType[] = ['text', 'widget', 'web', 'image', 'slideshow', 'color'];
const dropped: LayerType[] = ['person', 'grid', 'screen', 'camera', 'display', 'audio', 'desktop'];
t('graphics are kept', kept.every((ty) => isGraphicLayer(layer(ty))));
t('people, screens, cameras and sound are dropped', dropped.every((ty) => !isGraphicLayer(layer(ty, {}, { deviceId: 'cam-1' }))));
t('full-frame picture or shape is a background, dropped', !isGraphicLayer(layer('image', full)) && !isGraphicLayer(layer('color', full)) && !isGraphicLayer(layer('slideshow', full)));
t('widgets and text stay even full-frame', isGraphicLayer(layer('widget', full)) && isGraphicLayer(layer('text', full)));
t('silent video kept, Sound file dropped', isGraphicLayer(layer('video', {}, { src: 'a.mp4' })) && !isGraphicLayer(layer('video', {}, { src: 'a.mp3', sound: true })));

const lt = layer('widget', {}, { kind: 'lowerThird', title: 'Hi' });
const cam = layer('camera', {}, { deviceId: 'secret-device' });
const vid = layer('video', {}, { src: 'loop.webm', muted: false });
const child: Scene = { id: 'child', name: 'Child', layers: [layer('grid'), layer('text', {}, { text: 'inner' })] };
const scene: Scene = {
  id: 's1', name: 'Live', layers: [layer('color', full), cam, lt, vid, layer('scene', full, { sceneId: 'child' }), layer('audio')],
  transition: { type: 'stinger', ms: 1200, src: 'whoosh.webm', cutAt: 500 }, nested: [child],
  vertical: { [cam.id]: { x: 1 }, [lt.id]: { x: 2 } },
};
const g = graphicsOnly(scene);
t('only graphics and scene sources remain', g.layers.map((l) => l.type).join(',') === 'widget,video,scene', g.layers.map((l) => l.type).join(','));
t('no device ids leave the server', !JSON.stringify(g).includes('secret-device'));
t('kept video is muted', g.layers.filter((l) => l.type === 'video').every((l) => l.muted && l.props.muted === true && l.volume === 0));
t('nested scene filtered the same way', g.nested?.[0]?.layers.map((l) => l.type).join(',') === 'text');
t('stinger (video with sound) becomes a fade', g.transition?.type === 'fade' && g.transition.src === '');
t('9:16 placements kept only for kept layers', Boolean(g.vertical) && !(cam.id in (g.vertical ?? {})) && lt.id in (g.vertical ?? {}));
t('saved scene is not changed', scene.layers.length === 6 && scene.transition?.type === 'stinger' && vid.muted === false);
const packed = graphicsOnly({ ...scene, pack: { id: 'signal', slot: 'live', version: '1.0.0' }, transition: { type: 'stinger', ms: 1200, src: 'x.webm', cutAt: 560, art: 'signal.sweep' } });
t('a pack stinger (art, no sound) stays a stinger with no video', packed.transition?.type === 'stinger' && packed.transition.art === 'signal.sweep' && packed.transition.src === '' && packed.transition.cutAt === 560);
t('the scene keeps its pack tag, so a pack switch plays the stinger on the overlay page', packed.pack?.id === 'signal');
t('fade and cut transitions unchanged', graphicsOnly({ ...scene, transition: { type: 'cut', ms: 0, src: '', cutAt: 0 } }).transition?.type === 'cut');

// Payload from the stage state
const brand = { name: 'B' } as unknown as BrandKit;
const show = { ...DEFAULT_SHOW, ticker: { on: false, text: 'prepared, not on air', at: 0 }, goal: { on: true, label: 'Subs', current: 3, target: 10, at: 0 } };
const live = { setupId: 'x', setupName: 'Setup', sceneId: 's1', scenes: [scene], active: scene, brand };
const p = overlayFromStage({ scene: live, show, serverNow: 123 });
t('payload carries graphics-only scene', p.scene?.layers.every((l) => l.type !== 'camera') === true && p.live);
t('payload carries no setup name or other scenes', !('setupName' in p) && !JSON.stringify(p).includes('"Setup"'));
t('prepared show text that is off air is not sent', !JSON.stringify(p).includes('prepared, not on air') && p.show?.goal.label === 'Subs');
t('server clock passed for the countdown', p.serverNow === 123);
t('no scene: nothing to draw', overlayFromStage({ scene: null, show, serverNow: 1 }).scene === null);

process.stdout.write(failed ? `\n${failed} check(s) failed\n` : '\nall overlay-link checks passed\n');
process.exit(failed ? 1 : 0);
