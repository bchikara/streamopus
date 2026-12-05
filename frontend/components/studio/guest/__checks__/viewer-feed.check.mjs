// Run: node --experimental-strip-types components/studio/guest/__checks__/viewer-feed.check.mjs
// A guest's "What viewers see" (components/studio/guest/viewerFeed.ts): offered only while a
// composed program goes out; the drawn scene is silent, nested scenes too; only people on stage
// (by the renderer's room metadata) are drawn.
const V = await import('../viewerFeed.ts');
let fail = 0;
const t = (name, ok) => { if (!ok) fail++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`); };

t('stream live: offered', V.viewerViewAvailable({ live: true, recording: false, programOnAir: false }));
t('plain take: not offered', !V.viewerViewAvailable({ live: false, recording: true, programOnAir: false }));
t('take with finished show: offered', V.viewerViewAvailable({ live: false, recording: true, programOnAir: true }));
t('nothing running: not offered (even if a stale on-air flag says so)', !V.viewerViewAvailable({ live: false, recording: false, programOnAir: true }));

const layer = (id, extra = {}) => ({ id, type: 'video', name: id, x: 0, y: 0, w: 10, h: 10, rotation: 0, crop: {}, opacity: 1, radius: 0, visible: true, locked: false, props: { src: 'a.mp4' }, ...extra });
const scene = { id: 's', name: 'S', layers: [layer('a'), layer('b', { muted: false, volume: 0.5 })], nested: [{ id: 'n', name: 'N', layers: [layer('c')] }] };
const quiet = V.silentScene(scene);
t('every layer muted', quiet.layers.every((l) => l.muted === true));
t('nested scene muted', quiet.nested[0].layers.every((l) => l.muted === true));
t('original scene untouched', scene.layers[1].muted === false && scene.layers[0].muted === undefined);
t('picture kept (volume, position)', quiet.layers[1].volume === 0.5 && quiet.layers[1].w === 10);

const p = (userId) => ({ userId, userName: userId, socketId: `s-${userId}`, role: 'guest', stream: null, screenStream: null, isCameraOn: true });
const people = new Map([['sock1', p('host')], ['sock2', p('g1')], ['sock3', p('g2')]]);
const on = V.onStageOf(people, ['host', 'g2']);
t('only people on stage', on.size === 2 && on.has('host') && on.has('g2') && !on.has('g1'));
t('keyed by user id', on.get('g2')?.socketId === 's-g2');

// "Viewers see: Be right back" (audit 2026-12-04 #13): the guest is told when the scene on air shows no people.
const L = (type, extra = {}) => ({ ...layer(type), type, props: {}, ...extra });
t('a people grid shows people', V.showsPeople({ id: 'live', name: 'Live', layers: [L('grid')] }));
t('a person box shows people', V.showsPeople({ id: 'live', name: 'Live', layers: [L('person')] }));
t('a hidden grid does not', !V.showsPeople({ id: 'x', name: 'X', layers: [L('grid', { visible: false })] }));
t('art and words only (Be right back): no people', !V.showsPeople({ id: 'brb', name: 'Be right back', layers: [L('widget'), L('text')] }));
t('a screen that falls back to people counts', V.showsPeople({ id: 'live', name: 'Live', layers: [L('display', { props: { empty: 'people' } })] }));
t('a nested scene with people counts', V.showsPeople({ id: 'o', name: 'O', layers: [L('scene', { props: { sceneId: 'n' } })], nested: [{ id: 'n', name: 'N', layers: [L('grid')] }] }));

console.log(fail ? `\n${fail} FAILED` : '\nALL PASS');
process.exit(fail ? 1 : 0);
