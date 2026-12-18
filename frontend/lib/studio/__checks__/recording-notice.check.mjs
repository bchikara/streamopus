// Run: node --experimental-strip-types lib/studio/__checks__/recording-notice.check.mjs
// The "you're being recorded" notice (lib/studio/recordingNotice.ts): words per role and place,
// the banner's life (start, arrival mid-take, dismiss, a transcript added, stop), the backstage
// indicator line.
import { NOTICE_IDLE, PRIVACY_HREF, captureOf, noticeStep, noticeText, stoppedText } from '../recordingNotice.ts';
import { guestStatus } from '../statusLine.ts';

let pass = 0;
let fail = 0;
const ok = (name, cond, got) => { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name, '—', JSON.stringify(got)); } };

const rec = ['recording'];
const show = (role, place, extra = {}) => noticeText({ role, place, kind: 'show', capture: rec, ...extra });

// Words per role.
ok('nothing captured: no notice', noticeText({ role: 'guest', place: 'stage', kind: 'show', capture: [] }) === null);
ok('host', show('host', 'stage').title === 'You’re recording' && show('host', 'stage').body.includes('anyone who joins later'), show('host', 'stage'));
ok('guest on stage is told they are recorded and agree by staying', show('guest', 'stage').title === 'You’re being recorded' && show('guest', 'stage').body.includes('By staying on stage, you agree') && show('guest', 'stage').recorded, show('guest', 'stage'));
ok('guest on stage, audio only', show('guest', 'stage', { audioOnly: true }).title === 'Your mic is being recorded');
ok('backstage guest: news, not recorded', show('guest', 'backstage').title === 'Recording has started on stage' && show('guest', 'backstage').body.startsWith('You’re backstage, so you’re not recorded') && !show('guest', 'backstage').recorded, show('guest', 'backstage'));
ok('producer off stage', show('producer', 'control').title === 'Recording has started' && show('producer', 'control').body.includes('not recorded') && !show('producer', 'control').recorded, show('producer', 'control'));
ok('guest before stage state arrives', show('guest', null).title === 'Recording has started');
const meeting = noticeText({ role: 'guest', place: null, kind: 'meeting', capture: rec });
ok('meeting attendee: Teams wording', meeting.title === 'Recording has started' && meeting.body === 'By staying in this meeting, you agree to being included in the recording.' && meeting.recorded, meeting);
ok('meeting co-host is told the same', noticeText({ role: 'producer', place: null, kind: 'meeting', capture: rec }).body === meeting.body);
ok('meeting host', noticeText({ role: 'host', place: null, kind: 'meeting', capture: rec }).title === 'You’re recording this meeting');
const aud = noticeText({ role: 'audience', place: null, kind: 'webinar', capture: rec });
ok('view-only audience', aud.title === 'This event is being recorded' && aud.body.includes('chat'), aud);
const both = ['recording', 'transcript'];
ok('recording and transcript, on stage', noticeText({ role: 'guest', place: 'stage', kind: 'show', capture: both }).title === 'You’re being recorded and transcribed');
ok('recording and transcript, backstage', noticeText({ role: 'guest', place: 'backstage', kind: 'show', capture: both }).title === 'Recording and transcription have started on stage');
ok('host recording and transcribing', noticeText({ role: 'host', place: 'stage', kind: 'show', capture: both }).title === 'You’re recording and transcribing');
ok('privacy link', PRIVACY_HREF === '/privacy#consent');

// Stopped line.
ok('stopped', stoppedText(rec) === 'Recording stopped' && stoppedText(both) === 'Recording and transcription stopped' && stoppedText(['transcript']) === 'Transcription stopped');

// Capture from the two switches: a show's transcript runs only during a take.
ok('capture of', captureOf(false, true).length === 0 && captureOf(true).join() === 'recording' && captureOf(true, true).join() === 'recording,transcript');

// The banner's life.
const run = (events, from = NOTICE_IDLE) => events.reduce((s, e) => noticeStep(s, e), from);
const on = { type: 'capture', capture: rec };
const off = { type: 'capture', capture: [] };
ok('starts: banner', run([on]).phase === 'banner');
ok('arriving mid-take (first state already recording): banner', noticeStep(NOTICE_IDLE, on).phase === 'banner');
ok('stays until dismissed (the same state again changes nothing)', run([on, on, on]).phase === 'banner');
ok('dismissed: gone for this take', run([on, { type: 'dismiss' }, on]).phase === null);
ok('transcript added after dismiss: shown again', run([on, { type: 'dismiss' }, { type: 'capture', capture: both }]).phase === 'banner');
ok('transcript dropped mid-take: no new banner', run([{ type: 'capture', capture: both }, { type: 'dismiss' }, on]).phase === null);
const stopped = run([on, off]);
ok('stops: short stopped line', stopped.phase === 'stopped' && stoppedText(stopped.was) === 'Recording stopped', stopped);
ok('stopped expires', noticeStep(stopped, { type: 'expire' }).phase === null);
ok('stop after dismiss still says stopped', run([on, { type: 'dismiss' }, off]).phase === 'stopped');
ok('next take after a dismissed one: banner again', run([on, { type: 'dismiss' }, off, { type: 'expire' }, on]).phase === 'banner');
ok('a new take while the stopped line shows: banner', run([on, off, on]).phase === 'banner');
ok('never recorded: nothing to say', run([off]).phase === null);
ok('expire leaves a banner alone', noticeStep(run([on]), { type: 'expire' }).phase === 'banner');

// The always-on indicator: backstage still says the stage records.
ok('backstage indicator while the stage records', guestStatus({ place: 'backstage', recording: false, live: false, audioOnly: false, roomRecording: true }).text === 'Recording on stage · you’re not recorded' && guestStatus({ place: 'backstage', recording: false, live: false, audioOnly: false, roomRecording: true }).tone === 'recording');
ok('backstage indicator otherwise unchanged', guestStatus({ place: 'backstage', recording: false, live: false, audioOnly: false }).text === 'Backstage · not seen or recorded');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
