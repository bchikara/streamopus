// Run: node --experimental-strip-types lib/recording/__checks__/record-selection.check.mjs
// Selective recording and mix-minus (rec-selective-mixminus): what each recorder takes when the host left a
// source out (lib/recording/takeStreams.ts), the guest's line (recordSelection.ts), and what a guest hears
// with mix-minus on (lib/audio/mixMinus.ts).
class FakeTrack { constructor(kind) { this.kind = kind; this.readyState = 'live'; this.enabled = true; } }
class FakeStream {
  constructor(tracks = []) { this.tracks = tracks; }
  getTracks() { return this.tracks; }
  getVideoTracks() { return this.tracks.filter((t) => t.kind === 'video'); }
  getAudioTracks() { return this.tracks.filter((t) => t.kind === 'audio'); }
}
globalThis.MediaStream = FakeStream;

const { pickTakeStreams } = await import('../takeStreams.ts');
const { readSkip, recordedLine, rowSummary, skippedOf } = await import('../recordSelection.ts');
const { hearsMixMinus, returnLevel } = await import('../../audio/mixMinus.ts');

let pass = 0;
let fail = 0;
const ok = (name, cond, got) => { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name, '-', JSON.stringify(got)); } };

const cam = new FakeTrack('video');
const mic = new FakeTrack('audio');
const screenTrack = new FakeTrack('video');
const media = { isCameraOn: true, isMicOn: true, localStream: new FakeStream([cam, mic]), localMicStream: new FakeStream([mic]), localScreenStream: new FakeStream([screenTrack]) };
const keys = (s) => Object.keys(s).sort().join(',');

ok('nothing left out: camera (with its sound) and screen', keys(pickTakeStreams(media, { audioOnly: false, withScreen: true })) === 'camera,screen');
const noScreen = pickTakeStreams(media, { audioOnly: false, withScreen: true, skip: ['screen'] });
ok('screen left out: no screen track', keys(noScreen) === 'camera');
const noCam = pickTakeStreams(media, { audioOnly: false, withScreen: true, skip: ['camera'] });
ok('camera left out: the mic alone, as its own audio track', keys(noCam) === 'audio,screen' && noCam.audio.getVideoTracks().length === 0 && noCam.audio.getAudioTracks()[0] === mic);
const noMic = pickTakeStreams(media, { audioOnly: false, withScreen: false, skip: ['mic'] });
ok('mic left out: the camera picture without its sound', keys(noMic) === 'camera' && noMic.camera.getAudioTracks().length === 0 && noMic.camera.getVideoTracks()[0] === cam);
ok('camera and mic left out: only the screen', keys(pickTakeStreams(media, { audioOnly: false, withScreen: true, skip: ['camera', 'mic'] })) === 'screen');
ok('everything left out: nothing recorded', keys(pickTakeStreams(media, { audioOnly: false, withScreen: true, skip: ['camera', 'mic', 'screen'] })) === '');
ok('audio only with the mic left out: nothing', keys(pickTakeStreams(media, { audioOnly: true, withScreen: true, skip: ['mic'] })) === '');
ok('audio only, camera left out: still the mic', keys(pickTakeStreams(media, { audioOnly: true, withScreen: true, skip: ['camera'] })) === 'audio');
const camOff = { ...media, isCameraOn: false };
ok('camera off, nothing left out: the mic (as before)', keys(pickTakeStreams(camOff, { audioOnly: false, withScreen: false })) === 'audio');
ok('camera off and mic muted: nothing (as before)', keys(pickTakeStreams({ ...camOff, isMicOn: false }, { audioOnly: false, withScreen: false })) === '');

const A = 'a'.repeat(24);
ok('stage selection read and cleaned', JSON.stringify(readSkip({ [A]: ['screen', 'x', 'camera'], b: 'bad', c: [] })) === JSON.stringify({ [A]: ['camera', 'screen'] }));
ok('a person\'s own entry, none for others or nobody', skippedOf({ [A]: ['mic'] }, A)[0] === 'mic' && skippedOf({ [A]: ['mic'] }, 'z').length === 0 && skippedOf(null, null).length === 0);
ok('guest line (same words as the server)', recordedLine(['screen']) === 'Recorded: your camera and microphone. Not recorded: your screen.', recordedLine(['screen']));
ok('host row summary', rowSummary([]) === 'All recorded' && rowSummary(['camera', 'mic']) === 'Not recording camera and microphone', rowSummary(['camera', 'mic']));

const HOST = 'h'.repeat(24);
const G1 = '1'.repeat(24);
const G2 = '2'.repeat(24);
const P = 'p'.repeat(24);
const stage = { hostId: HOST, producers: [P], mixMinus: true, mix: { people: { [G2]: { gain: 0.4, muted: false }, [HOST]: { gain: 1.8, muted: false } }, master: { gain: 0.5, muted: false } } };
ok('a guest hears the mix-minus; the host and producers do not', hearsMixMinus(stage, G1) && !hearsMixMinus(stage, HOST) && !hearsMixMinus(stage, P));
ok('another guest at their program level times the master', Math.abs(returnLevel(stage, G1, G2) - 0.2) < 1e-9, returnLevel(stage, G1, G2));
ok('a level over 100% is held to full volume (an element goes no higher)', returnLevel({ ...stage, mix: { ...stage.mix, master: { gain: 1, muted: false } } }, G1, HOST) === 1);
ok('a muted person is silent in the return', returnLevel({ ...stage, mix: { people: { [G2]: { gain: 1, muted: true } } } }, G1, G2) === 0);
ok('never their own voice', returnLevel(stage, G1, G1) === 0);
ok('off: everyone at their own volume', returnLevel({ ...stage, mixMinus: false }, G1, G2) === 1 && returnLevel(null, G1, G2) === 1);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
