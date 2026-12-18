// Standalone check for "a closed browser never leaves a take waiting" (utils/autoDeclare.ts). Pure: no database.
//
//   run (from backend/):  npx tsx src/utils/__checks__/auto-declare.check.ts
//
// Asserts the timing rule (never while recording or once declared; 2 minutes after the person is gone; 15 minutes
// even with a tab open that sends nothing; never past the watch window) and the declare plan built from segment
// records (finished segments kept, every other one a lost stretch up to the next one or the take's end, streams
// with nothing finished left out, the primary stream's missing seconds).

import { autoDeclareDue, clockOf, planDeclare, UPLOAD_GRACE_MS } from '../autoDeclare';
import { UPLOAD_STALL_MS, UPLOAD_WATCH_WINDOW_MS } from '../uploadNotice';

let n = 0;
let fail = 0;
const t = (name: string, ok: boolean, extra?: unknown): void => {
  n++;
  if (!ok) fail++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra !== undefined && !ok ? `  ${JSON.stringify(extra)}` : ''}\n`);
};

const now = 10 * UPLOAD_WATCH_WINDOW_MS;
const base = { lastActivityMs: now - UPLOAD_GRACE_MS, now, recording: false, declared: false, connected: false };
t('gone, quiet for the grace: finish now', autoDeclareDue(base));
t('gone, a second short of the grace: wait', !autoDeclareDue({ ...base, lastActivityMs: now - UPLOAD_GRACE_MS + 1000 }));
t('still recording: never', !autoDeclareDue({ ...base, recording: true, lastActivityMs: 0 }));
t('already declared: never', !autoDeclareDue({ ...base, declared: true }));
t('a tab of theirs is open: wait past the grace', !autoDeclareDue({ ...base, connected: true }));
t('a tab is open but nothing came for the stall time: finish', autoDeclareDue({ ...base, connected: true, lastActivityMs: now - UPLOAD_STALL_MS }));
t('older than the watch window: left to the other sweeps', !autoDeclareDue({ ...base, lastActivityMs: now - UPLOAD_WATCH_WINDOW_MS - 1 }));

const seg = (streamType: 'camera' | 'audio' | 'screen', segmentIndex: number, segmentStartMs: number, completed: boolean) => ({ streamType, segmentIndex, segmentStartMs, completed });
const p1 = planDeclare([seg('camera', 0, 0, true), seg('camera', 1, 30_000, false), seg('camera', 2, 72_000, true)], 100_000);
t('declares every segment of the stream', p1.streams.camera === 3, p1);
t('the unfinished middle segment is lost up to the next one', JSON.stringify(p1.lost.camera) === JSON.stringify([{ index: 1, startMs: 30_000, durationMs: 42_000 }]), p1.lost);
t('42 s of the camera are missing', p1.lostSec === 42, p1.lostSec);
const p2 = planDeclare([seg('camera', 0, 0, true), seg('camera', 1, 50_000, false)], 92_000);
t('a last segment cut short is lost to the take\'s end', p2.lost.camera?.[0]?.durationMs === 42_000 && p2.lostSec === 42, p2);
const p3 = planDeclare([seg('camera', 0, 0, false), seg('audio', 0, 0, true)], 60_000);
t('a stream with nothing finished is left out', !('camera' in p3.streams) && p3.usable.join() === 'audio', p3);
const p4 = planDeclare([seg('camera', 0, 0, true), seg('camera', 1, 10_000, true)], 20_000);
t('everything arrived: nothing lost', !p4.lost.camera && p4.lostSec === 0, p4);
const p5 = planDeclare([seg('camera', 0, 0, true), seg('camera', 1, 10_000, false)], null);
t('the take\'s end unknown: a lost last segment still gets a stretch', (p5.lost.camera?.[0]?.durationMs ?? 0) >= 1000, p5);
t('clock: 0:42 and 1:05', clockOf(42) === '0:42' && clockOf(65) === '1:05');

process.stdout.write(`\n${n - fail}/${n} passed\n`);
process.exit(fail ? 1 : 0);
