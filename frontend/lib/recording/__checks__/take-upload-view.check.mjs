// Run: node --experimental-strip-types lib/recording/__checks__/take-upload-view.check.mjs
// The words for an unfinished take upload on Today, the Library and Needs you (lib/recording/takeUploadView.ts):
// a spinner only while it really moves, Resume only where the local copy is, Keep/Remove once it will not finish.
import { takeUploadLine, groupUploadLine, uploadNeed, safetyLine, copyAction, uploadsSummary, inFlightNotOnTakes } from '../takeUploadView.ts';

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

// The device's copy (security review: the only full copy is never thrown away while the take can come back).
t('copy: every part on the server, drop it without sending', copyAction('complete', true), 'drop');
t('copy: take in the Trash, keep it and send nothing', copyAction('trashed', true), 'keep');
t('copy: approved, keep it and send nothing', copyAction('approved', true), 'keep');
t('copy: purged session take, drop it', copyAction('gone', true), 'drop');
t('copy: no take yet for a take with no session, send it', copyAction('gone', false), 'send');
t('copy: finished by the server without it, send the rest', copyAction('auto', true), 'send');
t('copy: never declared, send it', copyAction('none', true), 'send');
t('copy: server unreachable, send (it reconciles parts first)', copyAction(undefined, true), 'send');

// The subtitle counts from the Needs you list, so the two never disagree.
const needs = [{ key: 'p-1', tone: 'grey' }, { key: 'p-2', tone: 'red' }, { key: 'p-3', tone: 'red' }, { key: 'm-4', tone: 'lime' }];
t('subtitle: 2 did not finish, 1 paused', uploadsSummary(needs), '2 uploads didn’t finish, 1 paused');
t('subtitle: only paused', uploadsSummary([{ key: 'p-1', tone: 'grey' }]), '1 upload paused');
t('subtitle: a gap and a failed upload in flight count as not finished', uploadsSummary([{ key: 'e-m-1', tone: 'red' }, { key: 'u-x:y', tone: 'red' }]), '2 uploads didn’t finish');
t('subtitle: moments only, no upload part', uploadsSummary([{ key: 'm-1', tone: 'lime' }]), null);
// One stuck take is said once.
const rows = [{ takeKey: 'take-1:u1' }, { takeKey: 'take-2:u1' }];
t('in flight: a take already shown as paused is not listed again', inFlightNotOnTakes(rows, [{ upload: u('stalled') }]).map((r) => r.takeKey), ['take-2:u1']);
t('in flight: a take still uploading keeps its progress row', inFlightNotOnTakes(rows, [{ upload: u('uploading') }]).length, 2);

process.stdout.write(fail ? `\n${fail} failed\n` : '\nall passed\n');
process.exit(fail ? 1 : 0);
