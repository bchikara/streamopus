// Standalone check for the backup copy's timing and decisions (services/backupCopy/plan.ts, patchArgs.ts).
//
//   run (from backend/):  npx tsx src/services/backupCopy/__checks__/backup-plan.check.ts
//
// Asserts: span merge and subtraction; pauses placed on the wall clock; wall to finished-take time;
// a backup file split around a pause with the right file offsets; a late joiner's offset; which
// person and which stretch uses the backup (none, patch, whole, short jitter ignored); what happens
// to each person after the wait; the output timeline keeps the take's clock; the ffmpeg command;
// retention picks only expired, undeleted files.

import {
  backupCoverage, buildTimeline, decideFallback, expiredKeys, mergeSpans, pausesOnWall, pieceParts,
  primaryStream, settleAction, subtractSpans, timelineLength, wallToActive, type BackupPiece,
} from '../plan';
import { buildPatchArgs } from '../patchArgs';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

// Spans
t('merge joins overlapping and touching spans', same(mergeSpans([{ fromSec: 5, toSec: 8 }, { fromSec: 0, toSec: 2 }, { fromSec: 2, toSec: 3 }, { fromSec: 7, toSec: 9 }]), [{ fromSec: 0, toSec: 3 }, { fromSec: 5, toSec: 9 }]));
t('subtract cuts holes', same(subtractSpans([{ fromSec: 0, toSec: 10 }], [{ fromSec: 2, toSec: 3 }, { fromSec: 8, toSec: 12 }]), [{ fromSec: 0, toSec: 2 }, { fromSec: 3, toSec: 8 }]));
t('subtract of nothing keeps all', same(subtractSpans([{ fromSec: 1, toSec: 4 }], []), [{ fromSec: 1, toSec: 4 }]));

// Pauses: cut at 10 s for 5 s, cut at 20 s (finished clock) for 3 s.
const cuts = [{ atSec: 20, durationSec: 3 }, { atSec: 10, durationSec: 5 }];
t('pauses sit on the wall clock after earlier pauses', same(pausesOnWall(cuts), [{ fromSec: 10, toSec: 15 }, { fromSec: 25, toSec: 28 }]));
t('wall before any pause is unchanged', wallToActive(8, cuts) === 8);
t('wall inside a pause lands on its cut', wallToActive(12, cuts) === 10);
t('wall after a pause loses the pause', wallToActive(17, cuts) === 12);
t('wall after both pauses loses both', wallToActive(30, cuts) === 22);

// A piece recorded from the take's start to 30 s wall: three live parts with file offsets.
const full: BackupPiece = { key: 'a', wallStartSec: 0, durationSec: 30 };
t('a piece is split around the pauses', same(pieceParts(full, cuts), [
  { active: { fromSec: 0, toSec: 10 }, fileFromSec: 0 },
  { active: { fromSec: 10, toSec: 20 }, fileFromSec: 15 },
  { active: { fromSec: 20, toSec: 22 }, fileFromSec: 28 },
]));
// Late joiner: their backup starts 12 s into the wall clock (inside the first pause).
const late: BackupPiece = { key: 'b', wallStartSec: 12, durationSec: 10 };
t('a late joiner starts at the pause cut, the paused seconds skipped in the file', same(pieceParts(late, cuts), [{ active: { fromSec: 10, toSec: 17 }, fileFromSec: 3 }]));
t('coverage merges a person\'s pieces', same(backupCoverage([full, late], cuts), [{ fromSec: 0, toSec: 22 }]));

// Who uses the backup, and where
const backup = [{ fromSec: 0, toSec: 60 }];
t('own recording complete: no backup', decideFallback({ durationSec: 60, covered: [{ fromSec: 0, toSec: 60 }] }, backup).kind === 'none');
t('no backup saved: nothing to do', decideFallback(null, []).kind === 'none');
t('nothing of theirs arrived: whole take from backup', same(decideFallback(null, backup), { kind: 'whole', stretches: backup }));
const lost = decideFallback({ durationSec: 60, covered: [{ fromSec: 0, toSec: 20 }, { fromSec: 30, toSec: 60 }] }, backup);
t('a lost segment is filled from the backup', same(lost, { kind: 'patch', stretches: [{ fromSec: 20, toSec: 30 }] }));
const cutOff = decideFallback({ durationSec: 40, covered: [{ fromSec: 0, toSec: 40 }] }, backup);
t('a recording cut off early (tab closed) gets the rest from the backup', same(cutOff, { kind: 'patch', stretches: [{ fromSec: 40, toSec: 60 }] }));
t('start-up jitter is not patched', decideFallback({ durationSec: 60, covered: [{ fromSec: 0.4, toSec: 59.5 }] }, backup).kind === 'none');
t('the backup is not used where it has nothing either', same(decideFallback({ durationSec: 30, covered: [{ fromSec: 0, toSec: 30 }] }, [{ fromSec: 0, toSec: 25 }]), { kind: 'none' }));

// After the wait
t('primary stream is the camera', primaryStream({ camera: {}, audio: {} }) === 'camera');
t('primary stream is the mic without camera', primaryStream({ audio: {} }) === 'audio');
t('still assembling waits', settleAction({ status: 'assembling' }) === 'wait');
t('closed tab, never completed: whole backup', settleAction(null) === 'whole');
t('failed before their camera saved: whole backup', settleAction({ status: 'error', streams: {} }) === 'whole');
t('saved camera: repair holes', settleAction({ status: 'ready', streams: { camera: { durationSec: 10 } } }) === 'repair');
t('already settled from the backup: nothing more', settleAction({ status: 'ready', streams: {} }) === 'done');

// Timeline keeps the take's clock
const tl = buildTimeline({ durationSec: 40, covered: [{ fromSec: 0, toSec: 40 }] }, [{ fromSec: 40, toSec: 60 }], [{ key: 'x', wallStartSec: 0, durationSec: 70 }], []);
t('patched tail: own file then backup from the same moment', same(tl, [{ src: 'local', fromSec: 0, toSec: 40 }, { src: 'backup', piece: 0, fromSec: 40, toSec: 60 }]));
t('patched output is as long as the take', timelineLength(tl) === 60);
const withPause = buildTimeline({ durationSec: 30, covered: [{ fromSec: 0, toSec: 5 }, { fromSec: 15, toSec: 30 }] }, [{ fromSec: 5, toSec: 15 }], [full], cuts);
t('a hole across a pause reads the backup past the paused seconds', same(withPause, [
  { src: 'local', fromSec: 0, toSec: 5 },
  { src: 'backup', piece: 0, fromSec: 5, toSec: 10 },
  { src: 'backup', piece: 0, fromSec: 15, toSec: 20 },
  { src: 'local', fromSec: 15, toSec: 30 },
]));
const lateWhole = buildTimeline(null, [{ fromSec: 10, toSec: 17 }], [late], cuts);
t('a late joiner from the backup alone starts with blank until they joined', same(lateWhole, [{ src: 'blank', durationSec: 10 }, { src: 'backup', piece: 0, fromSec: 3, toSec: 10 }]));

// ffmpeg command
const args = buildPatchArgs(tl, { localPath: '/l.webm', backupPaths: ['/b.mp4'], has: { local: { video: true, audio: true }, backup: [{ video: true, audio: true }] }, frame: { width: 1280, height: 720 } }, '/out.mp4');
const joined = args.join(' ');
t('each piece is its own trimmed input', joined.includes('-ss 0 -t 40 -i /l.webm') && joined.includes('-ss 40 -t 20 -i /b.mp4'));
t('pieces are fitted to one frame and joined', joined.includes('scale=1280:720') && joined.includes('concat=n=2:v=1:a=1[v][a]'));
const sound = buildPatchArgs(lateWhole, { localPath: null, backupPaths: ['/b.mp4'], has: { local: { video: false, audio: false }, backup: [{ video: true, audio: true }] }, frame: null }, '/out.m4a');
t('sound-only output has no picture and blank is silence', !sound.join(' ').includes('[v]') && sound.join(' ').includes('anullsrc') && sound.join(' ').includes('concat=n=2:v=0:a=1[a]'));
let threw = false;
try { buildPatchArgs([{ src: 'local', fromSec: 0, toSec: 1 }], { localPath: null, backupPaths: [], has: { local: { video: false, audio: false }, backup: [] }, frame: null }, '/x'); } catch { threw = true; }
t('a timeline using a missing own file is refused', threw);

// Retention
const now = Date.UTC(2026, 10, 25);
const keys = expiredKeys({ pieces: [
  { key: 'old', deleteAfter: new Date(now - 1) },
  { key: 'gone', deleteAfter: new Date(now - 1), deleted: true },
  { key: 'later', deleteAfter: new Date(now + 1000) },
  { key: 'used' },
] }, now);
t('retention deletes only expired, undeleted backups (used ones have no date)', same(keys, ['old']));

process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nall passed\n');
process.exit(failed ? 1 : 0);
