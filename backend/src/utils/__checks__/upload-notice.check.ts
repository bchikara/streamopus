// Standalone check for the host's "Upload from <name> didn't finish" line (utils/uploadNotice.ts). Pure: no database.
//
//   run (from backend/):  npx tsx src/utils/__checks__/upload-notice.check.ts
//
// Asserts: a stall is flagged only for an open, quiet, undeclared upload while
// the studio is not recording; one line per person per take (a second stall
// or the same outcome again adds nothing); a stall that ends in gaps or a
// failed assembly retitles the same line; finishing after all removes it, and
// finishing with no line does nothing; the words for a guest and for the host.

import {
  isStalled, uploadNoticeAction, uploadNoticeKey, uploadNoticeText, UPLOAD_STALL_MS, UPLOAD_WATCH_WINDOW_MS,
  takeUploadState, uploaderNoticeKey, uploaderNoticeText, UPLOAD_ABANDON_MS, ASSEMBLY_STALL_MS,
  type UploadNoticeEvent, type UploadNoticeStage,
} from '../uploadNotice';

let n = 0;
let fail = 0;
const t = (name: string, ok: boolean, extra?: unknown): void => {
  n++;
  if (!ok) fail++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra !== undefined && !ok ? `  ${JSON.stringify(extra)}` : ''}\n`);
};

const now = 10 * UPLOAD_WATCH_WINDOW_MS;
const base = { lastActivityMs: now - UPLOAD_STALL_MS, now, open: true, part: null, recording: false } as const;

// When an upload counts as stalled.
t('quiet for the stall time, open, undeclared: stalled', isStalled(base));
t('quiet one second less: not yet', !isStalled({ ...base, lastActivityMs: now - UPLOAD_STALL_MS + 1000 }));
t('every upload completed: not stalled', !isStalled({ ...base, open: false }));
t('the take was declared (assembling): not an upload problem', !isStalled({ ...base, part: 'assembling' }));
t('the part is ready: not stalled', !isStalled({ ...base, part: 'ready' }));
t('the studio is still recording: wait', !isStalled({ ...base, recording: true }));
t('older than the watch window: left alone', !isStalled({ ...base, lastActivityMs: now - UPLOAD_WATCH_WINDOW_MS - 1 }));

// One line, moved on by later events (de-dup and clear).
const run = (events: UploadNoticeEvent[]) => {
  let line: UploadNoticeStage | null = null;
  const actions: string[] = [];
  let created = 0;
  for (const e of events) {
    const a = uploadNoticeAction(line, e);
    actions.push(a);
    if (a === 'create') { created++; line = e as UploadNoticeStage; }
    if (a === 'retitle') line = e as UploadNoticeStage;
    if (a === 'remove') line = null;
  }
  return { line, actions, created };
};
const twice = run(['stalled', 'stalled', 'stalled']);
t('stalled three sweeps in a row: one line', twice.created === 1 && twice.line === 'stalled', twice);
const cleared = run(['stalled', 'complete']);
t('stalled then finished: the line is removed', cleared.line === null && cleared.actions[1] === 'remove', cleared);
const quiet = run(['complete']);
t('finished with no line: nothing happens', quiet.actions[0] === 'skip' && quiet.created === 0, quiet);
const gaps = run(['stalled', 'gaps']);
t('stalled then saved with gaps: same line retitled, not a second one', gaps.created === 1 && gaps.line === 'gaps' && gaps.actions[1] === 'retitle', gaps);
const failed = run(['stalled', 'failed', 'failed']);
t('stalled then failed (twice): retitled once', failed.created === 1 && failed.line === 'failed' && failed.actions[2] === 'skip', failed);
const late = run(['gaps', 'stalled']);
t('a stall after a final outcome does not undo it', late.line === 'gaps' && late.actions[1] === 'skip', late);
const recovered = run(['failed', 'complete']);
t('failed, then the take re-sent and assembled whole: removed', recovered.line === null, recovered);
const direct = run(['failed']);
t('a failed assembly with no stall first: one new line', direct.created === 1 && direct.line === 'failed', direct);

// Keys and words.
t('the key is per take and person', uploadNoticeKey('t1', 'u1') !== uploadNoticeKey('t1', 'u2') && uploadNoticeKey('t1', 'u1') === uploadNoticeKey('t1', 'u1'));
t('the key fits the 200-character limit', uploadNoticeKey('x'.repeat(300), 'u').length === 200);
const guest = uploadNoticeText('stalled', 'Sam');
t('a guest: "Upload from Sam didn\'t finish"', guest.title === "Upload from Sam didn't finish", guest);
const own = uploadNoticeText('failed', null);
t('the host\'s own: "Your upload didn\'t finish"', own.title === "Your upload didn't finish" && own.body.includes('your'), own);
t('gaps are counted in the body', uploadNoticeText('gaps', 'Sam', 2).body.includes('2 gaps') && uploadNoticeText('gaps', 'Sam', 1).body.includes('1 gap '));

// Where a processing take stands (Today, Library, Needs you): never "uploading" forever.
const take = { processing: true, lastActivityMs: now - UPLOAD_STALL_MS, now, recording: false, open: true, hasMedia: true, assembling: false };
t('a ready take has no upload state', takeUploadState({ ...take, processing: false }) === null);
t('parts arrived a minute ago: uploading', takeUploadState({ ...take, lastActivityMs: now - 60_000 }) === 'uploading');
t('the studio is still recording it: uploading, however quiet', takeUploadState({ ...take, recording: true, lastActivityMs: 0 }) === 'uploading');
t('quiet for the stall time with an open upload: paused (stalled)', takeUploadState(take) === 'stalled');
t('quiet, nothing open but parts arrived and nothing declared: still waits on the device', takeUploadState({ ...take, open: false }) === 'stalled');
t('quiet past the cut-off: abandoned', takeUploadState({ ...take, lastActivityMs: now - UPLOAD_ABANDON_MS }) === 'abandoned');
t('three weeks quiet (the 27 Nov takes): abandoned', takeUploadState({ ...take, lastActivityMs: now - 21 * 24 * 3600_000 }) === 'abandoned');
t('0 sec, no upload ever opened, quiet: abandoned', takeUploadState({ ...take, open: false, hasMedia: false }) === 'abandoned');
t('0 sec but an upload is open: the device may still send it', takeUploadState({ ...take, hasMedia: false }) === 'stalled');
t('0 sec and brand new: uploading', takeUploadState({ ...take, open: false, hasMedia: false, lastActivityMs: now - 5000 }) === 'uploading');
t('declared and assembling, quiet under an hour: uploading', takeUploadState({ ...take, open: false, assembling: true, lastActivityMs: now - ASSEMBLY_STALL_MS + 1000 }) === 'uploading');
t('assembling for over an hour: did not finish', takeUploadState({ ...take, open: false, assembling: true, lastActivityMs: now - ASSEMBLY_STALL_MS }) === 'abandoned');
const mine = uploaderNoticeText('Morning Show');
t('the uploader is told where to fix it', mine.title === 'Your recording from Morning Show did not finish uploading' && mine.body.startsWith('Open Cue on the device you recorded on'), mine);
t('the uploader\'s key differs from the host\'s', uploaderNoticeKey('t1', 'u1') !== uploadNoticeKey('t1', 'u1') && uploaderNoticeKey('x'.repeat(300), 'u').length === 200);

process.stdout.write(`\n${n - fail}/${n} passed\n`);
process.exit(fail ? 1 : 0);
