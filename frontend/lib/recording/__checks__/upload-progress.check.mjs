// Run: node --experimental-strip-types lib/recording/__checks__/upload-progress.check.mjs
// After a take: progress, time left, "Safe to close", what the host sees, the leave and end warnings (lib/recording/uploadProgress.ts).
// Also the host's screen share joins their take as its own track (lib/recording/takeStreams.ts, audit bug 7).
import {
  summarizeUploads, safeToClose, uploadInFlight, formatTimeLeft, selfUploadLine, personUploadLabel, parseReport,
  stillUploading, waitingLine, endSessionUploadWarning, leaveWarning, smoothSpeed, sameUploadDisplay, toReport, NO_UPLOAD,
} from '../uploadProgress.ts';
import { pickTakeStreams } from '../takeStreams.ts';

let fail = 0;
const t = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { fail++; console.log('FAIL', name, 'got', JSON.stringify(got), 'want', JSON.stringify(want)); } else console.log('ok  ', name);
};
const e = (status, uploadedBytes, totalBytes, speed = 0, truncated = false) => ({ status, uploadedBytes, totalBytes, speed, truncated });
const MB = 1_000_000;

// The summary.
t('nothing recorded: none', summarizeUploads([]).phase, 'none');
t('still recording: recording, no percent', summarizeUploads([e('recording', 10, 20), e('uploading', 5, 10)]).phase, 'recording');
const up = summarizeUploads([e('uploading', 32 * MB, 50 * MB, 1 * MB), e('completed', 14 * MB, 14 * MB)]);
t('uploading: percent of all bytes', up.percent, 71);
t('uploading: seconds left from speed', up.secondsLeft, 18);
t('uploading: phase', up.phase, 'uploading');
t('no speed yet: time left unknown', summarizeUploads([e('uploading', 0, 10 * MB, 0)]).secondsLeft, null);
t('smoothed speed wins over the raw one', summarizeUploads([e('uploading', 0, 10 * MB, 5 * MB)], 1 * MB).secondsLeft, 10);
t('percent never claims 100 while uploading', summarizeUploads([e('uploading', 999, 1000, 1)]).percent, 99);
t('all bytes up, server not done: finishing', summarizeUploads([e('uploading', 10, 10)]).phase, 'finishing');
t('every part completed: saved at 100', [summarizeUploads([e('completed', 5, 5), e('completed', 9, 9)]).phase, summarizeUploads([e('completed', 5, 5)]).percent], ['saved', 100]);
t('a failed part, rest done: failed', summarizeUploads([e('completed', 5, 5), e('failed', 1, 5)]).phase, 'failed');
t('a failed part while another uploads: still uploading', summarizeUploads([e('uploading', 1, 5, 1), e('failed', 1, 5)]).phase, 'uploading');
t('truncated counted', summarizeUploads([e('completed', 5, 5, 0, true)]).truncated, 1);

// Safe to close.
t('saved is safe to close', safeToClose({ phase: 'saved' }), true);
for (const phase of ['none', 'recording', 'uploading', 'finishing', 'failed']) t(`${phase} is not "safe to close"`, safeToClose({ phase }), false);
t('in flight: uploading and finishing only', ['uploading', 'finishing', 'saved', 'failed', 'recording'].map((phase) => uploadInFlight({ phase })), [true, true, false, false, false]);

// Time left.
t('time left: seconds', [formatTimeLeft(4), formatTimeLeft(23), formatTimeLeft(59)], ['a few seconds left', 'about 25 sec left', 'about 1 min left']);
t('time left: minutes and hours', [formatTimeLeft(150), formatTimeLeft(5400)], ['about 3 min left', 'about 1.5 hr left']);
t('time left: unknown', formatTimeLeft(null), null);

// The person's own line.
t('own line while uploading', selfUploadLine(up), { text: 'Uploading your recording · 71% · about 20 sec left · keep this tab open', tone: 'progress' });
t('own line, unknown time', selfUploadLine(summarizeUploads([e('uploading', 0, 10, 0)])).text, 'Uploading your recording · 0% · keep this tab open');
t('own line when saved', selfUploadLine(summarizeUploads([e('completed', 5, 5)])), { text: 'Safe to close · your recording is saved', tone: 'safe' });
t('own line saved but cut short', selfUploadLine(summarizeUploads([e('completed', 5, 5, 0, true)])).tone, 'safe');
t('own line failed is the only red one', selfUploadLine(summarizeUploads([e('failed', 0, 5)])).tone, 'failed');
t('nothing to say while recording or idle', [selfUploadLine(summarizeUploads([e('recording', 1, 1)])), selfUploadLine(NO_UPLOAD)], [null, null]);

// What the host sees.
t('People panel labels', ['uploading', 'finishing', 'saved', 'failed', 'recording', 'none'].map((phase) => personUploadLabel({ phase, percent: 64, secondsLeft: 3 })?.text ?? null),
  ['Uploading 64%', 'Finishing upload', 'Saved', 'Upload failed', null, null]);
t('report over the wire keeps three fields', toReport(up), { phase: 'uploading', percent: 71, secondsLeft: 18 });
t('bad reports dropped', [parseReport(null), parseReport({ phase: 'hacked' }), parseReport('x')], [null, null, null]);
t('report numbers bounded', parseReport({ phase: 'uploading', percent: 400, secondsLeft: -3, extra: 'x' }), { phase: 'uploading', percent: 100, secondsLeft: null });
const now = 100_000;
const people = [
  { name: 'Sam', report: { phase: 'uploading', percent: 40, secondsLeft: 30 }, at: now - 2000 },
  { name: 'Ana', report: { phase: 'saved', percent: 100, secondsLeft: null }, at: now - 1000 },
  { name: 'Lee', report: { phase: 'uploading', percent: 10, secondsLeft: 99 }, at: now - 60_000 },
];
t('still uploading: fresh reports only', stillUploading(people, now), ['Sam']);
t('waiting line, one', waitingLine(['Sam']), 'Waiting for Sam’s upload');
t('waiting line, several', waitingLine(['Sam', 'Ana', 'Lee']), 'Waiting for uploads from Sam, Ana and Lee');
t('waiting line, none', waitingLine([]), null);
t('end warning, one person', endSessionUploadWarning(['Sam']), 'Sam’s recording is still uploading. Ending now keeps what has arrived; Sam’s browser keeps uploading.');
t('end warning, two', endSessionUploadWarning(['Sam', 'Ana']), 'Sam and Ana are still uploading their recordings. Ending now keeps what has arrived; their browsers keep uploading.');
t('end warning, nobody', endSessionUploadWarning([]), null);

// Closing the tab.
const uploading = { phase: 'uploading' };
const idle = { phase: 'none' };
t('guest uploading is warned', leaveWarning({ role: 'guest', recording: false, upload: uploading, othersHere: true }), 'Your recording is still uploading. Keep this tab open until it says Safe to close.');
t('host uploading alone is warned too', leaveWarning({ role: 'host', recording: false, upload: uploading, othersHere: false }) !== null, true);
t('guest after "Safe to close" leaves freely', leaveWarning({ role: 'guest', recording: false, upload: { phase: 'saved' }, othersHere: true }), null);
t('guest recording is warned', leaveWarning({ role: 'guest', recording: true, upload: { phase: 'recording' }, othersHere: true }) !== null, true);
t('host with people here is warned', leaveWarning({ role: 'host', recording: false, upload: idle, othersHere: true }) !== null, true);
t('host alone and idle leaves freely', leaveWarning({ role: 'host', recording: false, upload: idle, othersHere: false }), null);

// Smoothing and render skipping.
t('speed smoothing', [smoothSpeed(0, 10), smoothSpeed(10, 0), smoothSpeed(10, 20)], [10, 10, 13]);
t('same display: tiny byte change skipped', sameUploadDisplay(summarizeUploads([e('uploading', 500, 1000, 100)]), summarizeUploads([e('uploading', 501, 1000, 100)])), true);
t('same display: phase change not skipped', sameUploadDisplay(summarizeUploads([e('uploading', 5, 10)]), summarizeUploads([e('completed', 10, 10)])), false);

// Audit bug 7: the host's shared screen is in their take, as its own track (like guests').
class FakeTrack { constructor(kind) { this.kind = kind; this.enabled = true; this.readyState = 'live'; } }
class FakeStream { constructor(tracks) { this.tracks = tracks; } getVideoTracks() { return this.tracks.filter((x) => x.kind === 'video'); } getAudioTracks() { return this.tracks.filter((x) => x.kind === 'audio'); } }
const cam = new FakeStream([new FakeTrack('video'), new FakeTrack('audio')]);
const mic = new FakeStream([new FakeTrack('audio')]);
const screen = new FakeStream([new FakeTrack('video')]);
const media = { isCameraOn: true, isMicOn: true, localStream: cam, localMicStream: mic, localScreenStream: screen };
t('screen share is its own track', Object.keys(pickTakeStreams(media, { audioOnly: false, withScreen: true })).sort(), ['camera', 'screen']);
t('no share, no screen track', Object.keys(pickTakeStreams({ ...media, localScreenStream: null }, { audioOnly: false, withScreen: true })), ['camera']);
t('audio only never records the screen', Object.keys(pickTakeStreams(media, { audioOnly: true, withScreen: true })), ['audio']);
// live-multi-screenshare: a second and third screen shared at once are each their own stream; an ended one is left out.
const screen2 = new FakeStream([new FakeTrack('video')]);
const ended = new FakeStream([Object.assign(new FakeTrack('video'), { readyState: 'ended' })]);
const screen3 = new FakeStream([new FakeTrack('video'), new FakeTrack('audio')]);
t('extra screens are screen2 and screen3', Object.keys(pickTakeStreams({ ...media, localExtraScreens: [screen2, screen3] }, { audioOnly: false, withScreen: true })).sort(), ['camera', 'screen', 'screen2', 'screen3']);
t('an ended extra screen is not recorded', Object.keys(pickTakeStreams({ ...media, localExtraScreens: [ended, screen3] }, { audioOnly: false, withScreen: true })).sort(), ['camera', 'screen', 'screen2']);
t('audio only records no extra screen', Object.keys(pickTakeStreams({ ...media, localExtraScreens: [screen2] }, { audioOnly: true, withScreen: true })), ['audio']);

process.exit(fail ? 1 : 0);
