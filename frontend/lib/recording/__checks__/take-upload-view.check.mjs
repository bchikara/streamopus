// Run: node --experimental-strip-types lib/recording/__checks__/take-upload-view.check.mjs
// The words for an unfinished take upload on Today, the Library and Needs you (lib/recording/takeUploadView.ts):
// a spinner only while it really moves, Resume only where the local copy is, Keep/Remove once it will not finish.
import { takeUploadLine, groupUploadLine, uploadNeed, safetyLine } from '../takeUploadView.ts';

let fail = 0;
const t = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fail++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${ok ? '' : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}\n`);
};
const u = (state, arrived = false) => ({ state, lastActivityAt: '2026-11-27T10:00:00Z', clientId: 'take-1', arrived });

t('really uploading: spinner', takeUploadLine(u('uploading')).text + takeUploadLine(u('uploading')).spinner, 'Uploading…true');
t('paused elsewhere: where to fix it, no spinner, no resume', takeUploadLine(u('stalled')), { text: 'Upload paused · open Cue on the device that recorded it', tone: 'paused', spinner: false, resume: false, keep: false, remove: false });
t('paused and this browser holds the copy: Resume upload', takeUploadLine(u('stalled'), true).resume, true);
t('paused but finishing here now: uploading', takeUploadLine(u('stalled'), true, true).text, 'Uploading…');
t('did not finish, nothing playable: Remove only', takeUploadLine(u('abandoned')), { text: 'Upload didn’t finish', tone: 'failed', spinner: false, resume: false, keep: false, remove: true });
t('did not finish, some tracks arrived: Keep what arrived too', takeUploadLine(u('abandoned', true)).keep, true);
t('no line ever says keep it open', [takeUploadLine(u('uploading')), takeUploadLine(u('stalled')), takeUploadLine(u('abandoned'))].some((l) => /keep it open/i.test(l.text)), false);

t('group: two paused', groupUploadLine(['stalled', 'stalled', null])?.text, '2 uploads paused');
t('group: two did not finish', groupUploadLine(['abandoned', 'abandoned'])?.text, '2 didn’t finish');
t('group: worst state leads', groupUploadLine(['uploading', 'stalled', 'abandoned'])?.text, '1 upload didn’t finish');
t('group: one uploading', groupUploadLine(['uploading', null])?.text, 'Uploading 1 take…');
t('group: all safe gives no line', groupUploadLine([null, undefined]), null);

t('needs you: paused', uploadNeed(u('stalled'), 'Morning Show'), { text: 'An upload in Morning Show is paused', tone: 'grey', action: 'See' });
t('needs you: did not finish is red', uploadNeed(u('abandoned'), 'Morning Show')?.tone, 'red');
t('needs you: still uploading is not a need', uploadNeed(u('uploading'), 'Morning Show'), null);

t('safety: backup filled 42 s', safetyLine({ kind: 'backup', sec: 42 }), { text: 'Safe (backup quality for 0:42)', tone: 'safe' });
t('safety: no backup, honest gap', safetyLine({ kind: 'missing', sec: 42 }), { text: 'Upload didn’t finish · 42 sec missing', tone: 'failed' });
t('safety: device came back', safetyLine({ kind: 'upgraded', sec: 0 }).text, 'Safe · full quality arrived later');

process.stdout.write(fail ? `\n${fail} failed\n` : '\nall passed\n');
process.exit(fail ? 1 : 0);
