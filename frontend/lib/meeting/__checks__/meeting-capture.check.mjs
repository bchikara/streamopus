// Run: node --experimental-strip-types lib/meeting/__checks__/meeting-capture.check.mjs
// When a browser sends its mic for the live meeting transcript (lib/meeting/capture.ts):
// opt-out, pause/resume, mic off and the end all stop it; quiet windows are not sent; windows overlap.
import { BACKOFF_MS, STEP_MS, WINDOW_MS, chunkQuery, pickMime, selfStatus, shouldTranscribe, worthSending } from '../capture.ts';

let pass = 0;
let fail = 0;
const ok = (name, cond, got) => { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name, '-', JSON.stringify(got)); } };

const on = { joined: true, ended: false, paused: false, optedOut: false, micOn: true, hasMic: true };
ok('in a live meeting with the mic on: sent', shouldTranscribe(on));
ok('opted out: never sent', !shouldTranscribe({ ...on, optedOut: true }));
ok('paused by the host: not sent', !shouldTranscribe({ ...on, paused: true }));
ok('resumed: sent again', shouldTranscribe({ ...on, paused: false }));
ok('mic off: not sent', !shouldTranscribe({ ...on, micOn: false }));
ok('no mic at all: not sent', !shouldTranscribe({ ...on, hasMic: false }));
ok('ended: not sent', !shouldTranscribe({ ...on, ended: true }));
ok('not joined yet: not sent', !shouldTranscribe({ ...on, joined: false }));

ok('self line: opted out wins', selfStatus({ ended: false, optedOut: true, paused: true, micOn: true }) === 'You are not transcribed');
ok('self line: paused', selfStatus({ ended: false, optedOut: false, paused: true, micOn: true }) === 'Transcription paused');
ok('self line: transcribed', selfStatus({ ended: false, optedOut: false, paused: false, micOn: true }) === 'Your mic is transcribed');

ok('windows overlap by 2 s', WINDOW_MS - STEP_MS === 2000 && STEP_MS > 0);
ok('a quiet window is not sent', !worthSending(0.005, WINDOW_MS));
ok('a spoken window is sent', worthSending(0.2, WINDOW_MS));
ok('a sliver is not sent', !worthSending(0.5, 300));
ok('backoff is at least a few windows', BACKOFF_MS >= 2 * STEP_MS);

const q = new URLSearchParams(chunkQuery(1000.4, 8000, 9500.6, false));
ok('query carries start, length and send time', q.get('start') === '1000' && q.get('dur') === '8000' && q.get('sent') === '9501' && !q.has('final'), q.toString());
ok('final window is marked', new URLSearchParams(chunkQuery(1, 2, 3, true)).get('final') === '1');

ok('WebM/Opus first where supported', pickMime(() => true) === 'audio/webm;codecs=opus');
ok('Safari falls back to MP4', pickMime((t) => t === 'audio/mp4') === 'audio/mp4');
ok('nothing supported: empty', pickMime(() => false) === '');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
