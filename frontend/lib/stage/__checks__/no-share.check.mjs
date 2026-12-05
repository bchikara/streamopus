// Run: node --experimental-strip-types lib/stage/__checks__/no-share.check.mjs
// A scene built around a shared screen with nothing shared (lib/stage/noShare.ts, audit 2026-12-04 #5):
// the screen marked `empty: 'people'` becomes a people grid in its own frame, the small camera boxes and
// the art frames drawn exactly around them step aside, a shared screen changes nothing, and a screen
// without the mark stays as designed.
const N = await import('../noShare.ts');
let fail = 0;
const t = (name, ok) => { if (!ok) fail++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`); };

const L = (id, type, at, props = {}) => ({ id, type, name: id, x: 0, y: 0, w: 100, h: 100, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: false, props, ...at });
const CAM = { x: 74.5, y: 62, w: 23.5, h: 29 };
const live = { id: 'live', name: 'Live', layers: [
  L('game', 'display', {}, { fit: 'contain', empty: 'people' }),
  L('cam', 'person', CAM, { bind: 'host' }),
  L('frame', 'widget', CAM, { kind: 'art', art: 'neonVice.frame' }),
  L('guests', 'grid', { x: 1.5, y: 10, w: 18, h: 40 }, { nameTags: true }),
  L('bar', 'widget', { x: 1.5, y: 2.5, w: 22, h: 5.5 }, { kind: 'art', art: 'neonVice.bar' }),
] };

const empty = N.withoutShare(live, () => false);
const byId = (id) => empty.layers.find((l) => l.id === id);
t('the empty screen becomes a people grid', byId('game').type === 'grid' && byId('game').visible);
t('a full-canvas screen hands the people a framed box', byId('game').x === 4 && byId('game').y === 11 && byId('game').w === 92);
t('the host camera box steps aside', byId('cam').visible === false);
t('its art frame steps aside too', byId('frame').visible === false);
t('the guests grid steps aside (nobody twice)', byId('guests').visible === false);
t('the live bar stays', byId('bar').visible === true);
t('the saved scene is untouched', live.layers[0].type === 'display' && live.layers[1].visible === true);

t('a shared screen changes nothing (same object)', N.withoutShare(live, (l) => l.id === 'game') === live);
const plain = { ...live, layers: live.layers.map((l) => (l.id === 'game' ? { ...l, props: { fit: 'contain' } } : l)) };
t('a screen without the mark stays empty as designed', N.withoutShare(plain, () => false) === plain);

const framed = { id: 'sig', name: 'Live', layers: [L('screen', 'display', { x: 2.5, y: 10.5, w: 70.5, h: 79.5 }, { empty: 'people' }), L('sframe', 'widget', { x: 2.5, y: 10.5, w: 70.5, h: 79.5 }, { kind: 'art', art: 'signal.frame' })] };
const sig = N.withoutShare(framed, () => false);
t('a framed screen keeps its own box and frame', sig.layers[0].x === 2.5 && sig.layers[0].w === 70.5 && sig.layers[1].visible === true);

t('expectsShare reads the mark', N.expectsShare(live) && !N.expectsShare(plain));
t('scenesWithScreen lists the scenes with a screen', N.scenesWithScreen({ scenes: [live, { id: 'brb', name: 'BRB', layers: [L('sky', 'widget', {}, { kind: 'art' })] }] }).map((s) => s.id).join() === 'live');

console.log(fail ? `\n${fail} FAILED` : '\nALL PASS');
process.exit(fail ? 1 : 0);
