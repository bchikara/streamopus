// Run: node --experimental-strip-types lib/meeting/__checks__/after-call.check.mjs
// Where the host lands after ending a meeting, and the meeting page's "what was kept" line,
// in every combination of notes (on/off) and recording (none/recording/saving/ready/failed) (lib/meeting/afterCall.ts).
import { afterEndPath, deleteBody, videoLineText, videoLinkLabel } from '../afterCall.ts';

let pass = 0;
let fail = 0;
const ok = (name, cond, got) => { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name, '-', JSON.stringify(got)); } };

const SID = 'a'.repeat(24);
const MID = 'b'.repeat(24);
const rec = (state, libraryKey = SID) => ({ state, libraryKey });

// Landing after End.
ok('notes, not recorded: the meeting page', afterEndPath({ notes: true, meetingId: MID, video: rec('none', null) }) === `/dashboard/library/meeting/${MID}`);
ok('notes, recorded: the meeting page (it links the recording)', afterEndPath({ notes: true, meetingId: MID, video: rec('saving') }) === `/dashboard/library/meeting/${MID}`);
ok('notes, meeting not known yet: the Meetings list', afterEndPath({ notes: true, meetingId: '', video: null }) === '/dashboard/library?tab=meetings');
ok('plain call, recorded: the recording', afterEndPath({ notes: false, meetingId: MID, video: rec('saving') }) === `/dashboard/library/${SID}`);
ok('plain call, recorded and ready: the recording', afterEndPath({ notes: false, meetingId: MID, video: rec('ready') }) === `/dashboard/library/${SID}`);
ok('plain call, recording failed: still its page, which says so', afterEndPath({ notes: false, meetingId: MID, video: rec('failed') }) === `/dashboard/library/${SID}`);
ok('plain call, not recorded: Today', afterEndPath({ notes: false, meetingId: MID, video: rec('none', null) }) === '/dashboard');
ok('plain call, could not ask: Today', afterEndPath({ notes: false, meetingId: MID, video: null }) === '/dashboard');
ok('plain call, recorded but no access to the show: Today', afterEndPath({ notes: false, meetingId: MID, video: rec('ready', null) }) === '/dashboard');

// The line, notes x recorded, ended.
const line = (notes, state, live = false) => videoLineText({ notes, live, state, where: 'the Library' });
ok('notes, not recorded: transcript only', line(true, 'none') === 'Transcript only. No audio or video was saved.');
ok('notes, recorded: never "Transcript only"', !line(true, 'ready').includes('Transcript only') && line(true, 'ready') === 'Recorded. The video is in the Library.');
ok('plain, not recorded: just a call, nothing saved (never "Transcript only")', line(false, 'none') === 'Just a call. Nothing was saved.');
ok('plain, recorded: recorded, never "Transcript" or "No audio"', line(false, 'saving') === 'Recorded. The video is being saved to the Library.' && !/Transcript|No audio/.test(line(false, 'ready')));
ok('failed reads failed either way', line(true, 'failed') === line(false, 'failed') && line(false, 'failed').includes('could not be saved'));
// Live.
ok('notes, live, not recorded', line(true, 'none', true) === 'Still open. Lines are added while people talk.');
ok('plain, live, not recorded: no talk of lines', line(false, 'none', true) === 'Still open. Nothing is being saved.');
ok('plain, live, recording: a call', line(false, 'recording', true) === 'Still open. This call is being recorded.');
ok('notes, live, recording: a meeting', line(true, 'recording', true) === 'Still open. This meeting is being recorded.');
ok("someone outside the show: the host's Library", videoLineText({ notes: false, live: false, state: 'ready', where: "the host's Library" }).endsWith("in the host's Library."));

// The link and the delete body.
ok('link: ready says watch', videoLinkLabel('ready') === 'Watch the recording');
ok('link: saving or recording opens the Library', videoLinkLabel('saving') === 'Open in the Library' && videoLinkLabel('recording') === 'Open in the Library');
ok('link: none or failed has none', videoLinkLabel('none') === null && videoLinkLabel('failed') === null);
ok('delete: plain recorded keeps the recording, no transcript talk', deleteBody({ notes: false, state: 'ready' }) === 'This call is removed from Meetings. The recording stays in the Library.');
ok('delete: notes recorded', deleteBody({ notes: true, state: 'ready' }).startsWith('The transcript waits in the Trash for 30 days'));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
