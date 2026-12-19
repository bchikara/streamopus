// Run: node --experimental-strip-types lib/edit/__checks__/angle-sync.check.mjs
// Camera sync offsets in the editor (lib/edit/angleSync.ts): set, nudge and clear (one change each,
// absent when none so an old edit is unchanged), which files can be the reference and which move,
// a sync answer applied on top of the reference's own offset, the file time the player reads, and
// the words and drift shown.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const A = await import('../angleSync.ts');
const D = await import('../doc.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const near = (a, b, e = 1e-9) => Math.abs(a - b) < e;
const DOC = { v: 1, format: 'landscape', clips: [{ id: 'k', start: 0, end: 60 }], people: {}, layouts: [], overlays: [], sounds: [], captions: { on: false, style: 'default' }, audio: { loudness: '-16' } };
const CAM1 = '1'.repeat(24); const CAM2 = '2'.repeat(24); const VOICE = '3'.repeat(24); const BOBCAM = '4'.repeat(24); const ROOM = '5'.repeat(24);
const ref = (trackId, hasAudio, fps) => ({ trackId, url: '', format: 'video/mp4', duration: 60, hasAudio, ...(fps ? { fps } : {}) });
const PEOPLE = [
  { id: 'ann', name: 'Ann', video: ref(CAM1, true, 25), angles: [ref(CAM2, true)], audio: ref(VOICE, true) },
  { id: 'bob', name: 'Bob', video: ref(BOBCAM, true) },
  { id: 'room', name: 'Room', video: ref(ROOM, false) },
];

// set, nudge, clear
let d = A.withCamOffsets(DOC, { [CAM2]: 1.23456 });
t('an offset is set, to the millisecond', d && d.camOffsets[CAM2] === 1.235);
t('the old document is untouched', !('camOffsets' in DOC));
t('the same offset again changes nothing', A.withCamOffsets(d, { [CAM2]: 1.235 }) === null);
const n = A.nudgeCam(d, CAM2, -A.frameSec(25));
t('a nudge of one frame (25 fps) moves it 40 ms', n && near(n.camOffsets[CAM2], 1.195));
t('nudge by 10 ms', near(A.nudgeCam(d, CAM2, 0.01).camOffsets[CAM2], 1.245));
const cleared = A.withCamOffsets(d, { [CAM2]: 0 });
t('back to 0: the key is gone, the edit is as it was', cleared && !('camOffsets' in cleared) && JSON.stringify(cleared) === JSON.stringify(DOC));
t('held to the range', A.withCamOffsets(DOC, { [CAM2]: 5000 }).camOffsets[CAM2] === A.MAX_CAM_OFFSET_SEC);
t('not a number is ignored', A.withCamOffsets(DOC, { [CAM2]: Number.NaN }) === null);
t('a frame is 1/30 s when the file does not say', near(A.frameSec(), 1 / 30) && near(A.frameSec(25), 0.04));

// which files move
const files = A.syncFilesOf(PEOPLE, DOC);
const by = Object.fromEntries(files.map((f) => [f.id, f]));
t('every camera and voice of the people shown', files.length === 5 && files.map((f) => f.kind).join() === 'camera,camera,voice,camera,camera');
t('a camera with a separate voice file moves', by[CAM1].movable && by[CAM2].movable);
t('a camera whose own sound is heard never moves', !by[BOBCAM].movable);
t('a voice file never moves', !by[VOICE].movable);
t('a silent room camera moves (by hand: no sound to sync by)', by[ROOM].movable && !by[ROOM].hasAudio);
t('a hidden person is left out', A.syncFilesOf(PEOPLE, { people: { bob: { hidden: true } } }).every((f) => f.personId !== 'bob'));
t('the reference starts on the first sound that never moves', A.defaultReference(files) === VOICE);
t('targets: movable cameras with sound, not the reference', A.syncTargets(files, VOICE).map((f) => f.id).join() === `${CAM1},${CAM2}`);
t('labels name the person and the camera', by[CAM2].label === 'Ann camera 2' && by[BOBCAM].label === 'Bob camera' && by[VOICE].label === 'Ann sound');

// applying a sync answer
const answer = [
  { id: CAM1, found: true, offsetSec: 0.5, confidence: 0.95, driftPpm: 0 },
  { id: CAM2, found: true, offsetSec: -2.25, confidence: 0.6, driftPpm: 40 },
  { id: ROOM, found: false, offsetSec: 0, confidence: 0, driftPpm: 0, reason: 'This file has no sound to sync by.' },
];
d = A.applySync(DOC, VOICE, answer);
t('found cameras take their offsets; not found ones stay', d && d.camOffsets[CAM1] === 0.5 && d.camOffsets[CAM2] === -2.25 && !(ROOM in d.camOffsets));
const moved = A.withCamOffsets(DOC, { [CAM1]: 1 });
d = A.applySync(moved, CAM1, [{ id: CAM2, found: true, offsetSec: 0.25, confidence: 1, driftPpm: 0 }]);
t('against a moved reference: its offset is added', d && d.camOffsets[CAM2] === 1.25 && d.camOffsets[CAM1] === 1);
t('nothing found: nothing changes', A.applySync(DOC, VOICE, [answer[2]]) === null);
t('words: synced, check it, weak, not found', A.matchWords(answer[0]) === 'Synced' && A.matchWords(answer[1]) === 'Synced, check it' && A.matchWords({ found: true, confidence: 0.2 }) === 'Weak match, check it' && A.matchWords(answer[2]) === 'Not found');
t('drift: 40 ppm over an hour is 144 ms; within a frame it is 0', A.driftMs(40, 3600) === 144 && A.driftMs(40, 60) === 0);

// where the player reads a moved camera (export: backend export-cam-offsets.check.ts)
t('file time: the slot and the offset taken off', near(A.fileTime(D.SOURCE_STRIDE + 10, D.SOURCE_STRIDE, 0.5), 9.5) && near(A.fileTime(10, 0, -2.25), 12.25));
t('the offset read back, 0 when none', A.camOffsetOf(moved, CAM1) === 1 && A.camOffsetOf(moved, CAM2) === 0 && A.camOffsetOf(DOC, undefined) === 0);

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
