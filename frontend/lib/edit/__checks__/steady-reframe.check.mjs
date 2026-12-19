// Run: node --experimental-strip-types lib/edit/__checks__/steady-reframe.check.mjs
// Steady picture and Keep in frame in the editor (lib/edit/footage.ts, lib/edit/keepInFrame.ts, pictureOps.ts):
// settings stored the way the server cleans them and Reset gives back the same document; which cameras get a
// steadied copy and how the preview swaps it in (same object when nothing changes, so the player is not rebuilt);
// the status lines; the share of the camera a tile shows; the keyframes feeding the preview's framing (viewAt and
// placement): a subject who walks across a wide camera stays inside a 9:16 tile, a fidgeting one never moves it.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const F = await import('../footage.ts');
const K = await import('../keepInFrame.ts');
const P = await import('../picture.ts');
const O = await import('../pictureOps.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const REC = 'cccccccccccccccccccccccc';
const MAIN = 'dddddddddddddddddddddddd';
const doc = (more = {}) => ({ v: 1, format: 'portrait', clips: [{ id: 'k0', start: 0, end: 100 }], people: {}, layouts: [{ id: 'l0', at: 0, kind: 'solo' }], overlays: [], sounds: [], captions: { on: false, style: 'default' }, audio: { loudness: '-16' }, ...more });
const cam = (id) => ({ trackId: id, url: `/api/stream/track/${id}`, format: 'video/webm', duration: 100, width: 1920, height: 1080, hasAudio: true });
const main = { recordingId: MAIN, sessionKey: 's', title: 'Take', duration: 100, audioOnly: false, hasTranscript: false, people: [{ id: A, name: 'Ana', video: cam('t1') }, { id: B, name: 'Bo', video: cam('t2') }] };
const added = { ...main, recordingId: REC, people: [{ id: A, name: 'Ana', video: cam('t3') }] };

// Storing
const base = doc();
const on = O.setPicture(base, A, 'camera', { steady: 'light', follow: { mode: 'calm', keys: [[0, 0.3, 0.5], [2, 0.6, 0.5]] } });
t('steady and follow are kept', on.people[A].camera.steady === 'light' && on.people[A].camera.follow.keys.length === 2);
t('bad values are dropped', !O.cleanPicture({ steady: 'wobbly', follow: { mode: 'calm', keys: [[1, 'x', 2]] } }));
const off = O.setPicture(on, A, 'camera', {});
t('turning both off gives back the very same document', JSON.stringify(off) === JSON.stringify(base));

// Which cameras, and the preview's copy
const d = O.setPicture(O.setPicture(base, A, 'camera', { steady: 'strong' }), B, 'camera', { exposure: 0.2 });
const wanted = F.steadyWanted([main, added], MAIN, d);
t('a steadied person: their camera in every source; others untouched', JSON.stringify(wanted) === JSON.stringify([{ trackId: 't1', kind: 'steady-strong' }, { trackId: 't3', kind: 'steady-strong' }]), JSON.stringify(wanted));
t('nothing ready: the very same source object', F.withSteady(main, new Set()) === main && F.withSteady(main, new Set(['t9:steady-light'])) === main);
const swapped = F.withSteady(main, new Set(['t1:steady-strong']));
t('ready: the camera plays the steadied copy, sound included', swapped.people[0].video.url === '/api/stream/track/t1?v=steady-strong' && swapped.people[0].video.hasAudio === true && swapped.people[1] === main.people[1]);

// Status lines
t('preparing line', F.footageLine([{ trackId: 't1', status: 'preparing', progress: 0.42 }], 'steady').text === 'Preparing steady picture… 42%');
t('subject failing for lack of Python says it is coming soon, never server wording', /^Keep in frame is coming soon to Cue\./.test(F.footageLine([{ trackId: 't1', status: 'error', progress: 0, error: 'Keep in frame needs Python with OpenCV on the server' }], 'subject').text));
t('ready line', F.footageLine([{ trackId: 't1', status: 'ready', progress: 1 }], 'steady').tone === 'ready');

// How much of the camera a tile shows
const share = F.windowShare(undefined, { w: 1920, h: 1080 }, { w: 1080, h: 1920 });
t('9:16 canvas of a 16:9 camera shows about a third of its width', Math.abs(share - 0.316) < 0.001, share.toFixed(3));
t('16:9 canvas of a 16:9 camera shows all of it', F.windowShare(undefined, { w: 1920, h: 1080 }, { w: 1920, h: 1080 }) === 1);

// Keyframes into the preview's framing
const samples = [];
for (let i = 0; i <= 36; i++) { const s = i / 3; const x = s < 3 ? 0.2 : s < 7 ? 0.2 + ((s - 3) / 4) * 0.6 : 0.8; samples.push([s, [[x + 0.004 * Math.sin(i * 2.1), 0.4, 0.08, 0.18]], null]); }
for (const mode of ['calm', 'active']) {
  const pic = { follow: { mode, keys: F.keysFor(samples, mode, share) } };
  let worst = 0;
  for (let f = 0; f <= 360; f++) {
    const s = f / 30;
    const x = s < 3 ? 0.2 : s < 7 ? 0.2 + ((s - 3) / 4) * 0.6 : 0.8;
    const v = P.viewAt(pic, [], A, s + 100000, s);
    const place = P.placement(pic, { w: 1920, h: 1080 }, { w: 1080, h: 1920 }, 'cover', v.zoom, v);
    const inTile = (x * 1920 - place.crop.x) / place.crop.w;
    worst = Math.max(worst, Math.abs(inTile - 0.5));
  }
  t(`${mode}: the walking person stays inside the 9:16 frame, never closer than a fifth of its width to an edge`, worst <= 0.3, `farthest from the middle: ${(worst * 100).toFixed(0)}% of the frame width`);
}
const fidget = Array.from({ length: 60 }, (_, i) => [i / 3, [[0.5 + 0.01 * Math.sin(i * 1.7), 0.4, 0.08, 0.18]], null]);
t('a fidgeting person: one keyframe, the frame holds still', F.keysFor(fidget, 'calm', share).length === 1);
t('Keep in frame frames the picture (not neutral)', !P.framingNeutral({ follow: { mode: 'calm', keys: [[0, 0.5, 0.5]] } }) && P.framingNeutral({ steady: 'light' }));
t('without keyframes viewAt is unchanged', JSON.stringify(P.viewAt({ fx: 0.3 }, [], A, 5)) === JSON.stringify({ zoom: 1, fx: 0.3, fy: 0.5 }));
t('smoothstep between keys, held outside', K.keysAt([[1, 0, 0], [3, 1, 1]], 2).fx === 0.5 && K.keysAt([[1, 0.2, 0], [3, 1, 1]], 0).fx === 0.2 && K.keysAt([[1, 0, 0], [3, 1, 1]], 9).fx === 1);

console.log(fail ? `${fail} FAILED` : 'ALL PASS');
process.exit(fail ? 1 : 0);
