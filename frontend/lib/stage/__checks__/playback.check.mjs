// Run: node --experimental-strip-types lib/stage/__checks__/playback.check.mjs
// A clip played into the live show (lib/stage/playback.ts): the position at time t matches the server's own rule
// (backend utils/mediaPlayback.ts) for play, pause, seek, loop and a clip that ran out; players jump only when they
// drift; the clip is drawn on top of the scene (also under clean feed and with no scene); only the host and
// producers control it; and its room track stays out of the stream renderer (so out of the program recording) and
// out of each person's own recording.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const P = await import('../playback.ts');
// The backend package is CommonJS, so its pure module is read as an ES module from a temporary .mts copy.
const fs = await import('node:fs');
const os = await import('node:os');
const path = await import('node:path');
const serverCopy = path.join(os.tmpdir(), `cue-media-playback-${process.pid}.mts`);
fs.copyFileSync(new URL('../../../../backend/src/utils/mediaPlayback.ts', import.meta.url), serverCopy);
const S = await import(serverCopy);
fs.rmSync(serverCopy);
const { applyShow } = await import('../show.ts');
const { newLayer } = await import('../scene.ts');
const { pickTakeStreams } = await import('../../recording/takeStreams.ts');
let fail = 0;
const t = (n, ok, x = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + n + (x ? '  ' + x : '')); };

const item = { id: 'a1b2c3d4e5f60718', name: 'Intro', kind: 'video', src: '/api/setups/assets/0f8fad5b-d9cb-469f-a165-70867728950e.mp4', durationMs: 10000, ref: 'asset:x' };
const T = 1_000_000;
const step = (m, op) => { const r = S.reduceMedia(m, { ...op, by: 'u1' }, op.at); if (!r.ok) throw new Error(r.message); return r.media; };

// Same answer as the server at every t, through a whole run of the transport.
let m = step(null, { op: 'load', item, play: true, at: T });
const states = [m];
m = step(m, { op: 'pause', at: T + 4000 }); states.push(m);
m = step(m, { op: 'play', at: T + 9000 }); states.push(m);
m = step(m, { op: 'seek', ms: 7500, at: T + 9500 }); states.push(m);
m = step(m, { op: 'loop', on: true, at: T + 10000 }); states.push(m);
const times = [0, 1, 999, 3500, 4000, 9000, 9500, 12000, 18000, 31234, 100000].map((d) => T + d);
const same = states.every((s) => times.every((at) => P.positionAt(P.readMedia(JSON.parse(JSON.stringify(s))), at) === S.positionAt(s, at) && P.hasEnded(P.readMedia(s), at) === S.hasEnded(s, at)));
t('client and server agree on the position at every t', same);
t('playing: position is elapsed time', P.positionAt(P.readMedia(states[0]), T + 3500) === 3500);
t('paused: frame held', P.positionAt(P.readMedia(states[1]), T + 60000) === 4000);
t('resumed after pause', P.positionAt(P.readMedia(states[2]), T + 10000) === 5000);
t('seek re-anchors', P.positionAt(P.readMedia(states[3]), T + 10500) === 8500);
t('loop wraps', P.positionAt(P.readMedia(states[4]), T + 10000 + 2500 + 10000) === 500);

// Players follow the server: jump only on real drift, pause when the server is paused.
const playing = P.readMedia(states[0]);
t('small drift is left alone', P.syncStep(playing, T + 3000, 3.1).seekTo === null && P.syncStep(playing, T + 3000, 3.1).play);
t('real drift jumps to the server', P.syncStep(playing, T + 3000, 5).seekTo === 3);
t('paused server pauses the player on its frame', !P.syncStep(P.readMedia(states[1]), T + 9999, 6).play && P.syncStep(P.readMedia(states[1]), T + 9999, 6).seekTo === 4);
t('ended clip stops', !P.syncStep(playing, T + 20000, 10).play);

// Drawn on top of the scene, also with clean feed and without a scene.
const bg = { ...newLayer('image'), id: 'bg', props: { src: 'bg.png', fit: 'cover' } };
const scene = { id: 's1', name: 'Live', layers: [bg, { ...newLayer('grid'), id: 'grid' }] };
const show = { rev: 1, clean: true, countdown: { phase: 'idle', durationMs: 1, endsAt: null, remainingMs: 1 }, goal: { on: false, label: '', current: 0, target: 1 }, ticker: { on: false, text: '' }, lowerThird: null, lastMoment: '', media: states[0] };
const drawn = applyShow(scene, show, { now: T, offset: 0, moment: null });
const top = drawn.layers[drawn.layers.length - 1];
t('clip is the top layer, full canvas', top.id === `show-media-${item.id}` && top.props.playback === true && top.w === 100 && top.h === 100);
t('clean feed does not hide the clip', top.visible);
t('clip carries the server timing', top.props.anchorAt === T && top.props.durationMs === 10000);
t('the saved scene is untouched', scene.layers.length === 2);
const corner = P.mediaLayer({ ...P.readMedia(states[0]), display: 'corner' }, 0);
t('corner is a picture in picture', corner.w < 50 && corner.x > 50);
t('no scene: clip over everyone on stage', P.applyMedia(null, P.readMedia(states[0]), 0).layers.map((l) => l.type).join() === 'grid,video');
t('nothing loaded adds no layer', P.applyMedia(scene, null, 0) === scene && applyShow(scene, { ...show, clean: false, media: null }, { now: T, offset: 0, moment: null }).layers.every((l) => !l.id.startsWith('show-media-')));
const back = P.mediaFromLayer(top);
t('layer reads back as the same timing', P.positionAt(back, T + 2500) === 2500);

// Roles.
t('host and producer control playback', P.canControlPlayback('host') && P.canControlPlayback('producer'));
t('guests cannot', !P.canControlPlayback('guest') && !P.canControlPlayback(null));

// Recording exclusion.
t('the room track is recognised', P.isMediaTrackName(P.MEDIA_TRACK_NAME) && !P.isMediaTrackName('src:camera:x') && !P.isMediaTrackName(undefined));
t('stream renderer never takes the clip track', !P.rendererWantsTrack(true, P.MEDIA_TRACK_NAME));
t('stream renderer still takes people on stage', P.rendererWantsTrack(true, 'microphone') && !P.rendererWantsTrack(false, 'microphone'));
// Ducking and the soundboard track.
const sound = step(null, { op: 'load', item: { ...item, kind: 'audio' }, play: true, at: T });
t('a sound clip ducks, read the same on both sides', P.readMedia(sound).duck === true && S.normalizeMedia(sound).duck === true && P.readMedia(states[0]).duck === false);
t('the duck flag reaches the stream page through the layer', P.mediaFromLayer(P.mediaLayer(P.readMedia(sound), 0)).duck === true);
t('the stream takes the soundboard from the host or a producer only', P.rendererWantsBoard(P.BOARD_TRACK_NAME, true, 'host') && P.rendererWantsBoard(P.BOARD_TRACK_NAME, false, 'producer') && !P.rendererWantsBoard(P.BOARD_TRACK_NAME, false, 'guest') && !P.rendererWantsBoard(P.MEDIA_TRACK_NAME, true, 'host'));
t('the soundboard track counts as a room media track (everyone in the studio subscribes)', P.isMediaTrackName(P.BOARD_TRACK_NAME));
const track = (kind) => ({ kind, enabled: true, readyState: 'live' });
const stream = (tracks) => ({ getVideoTracks: () => tracks.filter((x) => x.kind === 'video'), getAudioTracks: () => tracks.filter((x) => x.kind === 'audio'), getTracks: () => tracks });
const cam = stream([track('video'), track('audio')]);
const mic = stream([track('audio')]);
const clipTrack = track('audio');
const picked = pickTakeStreams({ isCameraOn: true, isMicOn: true, localStream: cam, localMicStream: mic, localScreenStream: null }, { audioOnly: false, withScreen: true });
const recorded = Object.values(picked).flatMap((s) => s.getTracks());
t('own recording takes camera and mic only', picked.camera === cam && Object.keys(picked).join() === 'camera' && !recorded.includes(clipTrack));
const audioOnly = pickTakeStreams({ isCameraOn: false, isMicOn: true, localStream: null, localMicStream: mic }, { audioOnly: true, withScreen: false });
t('audio-only take is the mic alone', audioOnly.audio === mic && !audioOnly.audio.getTracks().includes(clipTrack));
// Keep music out (rec-music-filter): the host's music bus is its own 'music' stream, never inside the voice.
const bus = stream([clipTrack]);
const withBus = pickTakeStreams({ isCameraOn: true, isMicOn: true, localStream: cam, localMicStream: mic, localScreenStream: null, music: bus }, { audioOnly: false, withScreen: true });
t('the host records music as its own stream next to the camera', withBus.music === bus && withBus.camera === cam && !withBus.camera.getTracks().includes(clipTrack));
const busAudioOnly = pickTakeStreams({ isCameraOn: false, isMicOn: true, localStream: null, localMicStream: mic, music: bus }, { audioOnly: true, withScreen: false });
t('audio-only take keeps music apart too', busAudioOnly.music === bus && busAudioOnly.audio === mic);
const musicAlone = pickTakeStreams({ isCameraOn: false, isMicOn: false, localStream: null, localMicStream: null, music: bus }, { audioOnly: false, withScreen: true });
t('music is never recorded alone (no camera or mic: no take)', Object.keys(musicAlone).length === 0);
const deadBus = stream([{ kind: 'audio', enabled: true, readyState: 'ended' }]);
t('an ended music bus is left out', !('music' in pickTakeStreams({ isCameraOn: true, isMicOn: true, localStream: cam, localMicStream: mic, music: deadBus }, { audioOnly: false, withScreen: true })));

if (fail) { console.log(`\n${fail} check(s) failed`); process.exit(1); }
console.log('\nall playback checks passed');
