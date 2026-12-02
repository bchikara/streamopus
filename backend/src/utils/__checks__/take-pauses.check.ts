// Standalone check for the take countdown and pause rules (utils/takePauses.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/take-pauses.check.ts
//
// Asserts: countdown seconds (default, off, clamped); a stale countdown is dropped; pauses are
// sorted and merged with the open one counted to now; the active clock leaves pauses out; cuts land
// on the finished timeline; who may pause or resume.

import { activeTakeMs, countdownSeconds, liveCountdown, normalizePauses, pausedBefore, pauseVerdict, takeCuts, takeStartAt } from '../takePauses';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};

t('take start: arrival minus how long the host had recorded', takeStartAt(100_000, 1200) === 98_800);
t('take start: nothing reported is the arrival', takeStartAt(100_000, undefined) === 100_000 && takeStartAt(100_000, 'x') === 100_000 && takeStartAt(100_000, -5) === 100_000);
t('take start: a report is capped at 30 s', takeStartAt(100_000, 3_600_000) === 70_000);
t('countdown default is 3 s', countdownSeconds(undefined) === 3);
t('countdown 0 means none', countdownSeconds(0) === 0);
t('countdown is capped at 10 s', countdownSeconds(60) === 10);
t('countdown rounds and is at least 1 s', countdownSeconds(0.2) === 1 && countdownSeconds(4.6) === 5);
t('countdown rejects junk', countdownSeconds('9') === 3 && countdownSeconds(-2) === 3);

t('a running countdown is live', liveCountdown({ endsAt: 10_000, seconds: 3 }, 8_000)?.endsAt === 10_000);
t('a countdown just over is still reported (late arrival sees 0)', liveCountdown({ endsAt: 10_000, seconds: 3 }, 12_000) !== null);
t('a stale countdown is dropped', liveCountdown({ endsAt: new Date(10_000), seconds: 3 }, 20_000) === null);
t('no countdown', liveCountdown(null, 0) === null);

const start = 100_000;
const closed = [{ from: start + 30_000, to: start + 40_000 }, { from: start + 10_000, to: start + 15_000 }];
const pauses = normalizePauses(closed, start + 60_000, start + 62_000);
t('pauses sorted', pauses[0].from === start + 10_000 && pauses[1].from === start + 30_000);
t('open pause counted to now', pauses.length === 3 && pauses[2].to === start + 62_000);
t('overlapping pauses merge', normalizePauses([{ from: 0, to: 10 }, { from: 5, to: 20 }], null, 30).length === 1);
t('empty pauses dropped', normalizePauses([{ from: 5, to: 5 }], null, 10).length === 0);

t('paused before 20 s is 5 s', pausedBefore(pauses, start, start + 20_000) === 5_000);
t('paused inside a pause counts up to the moment', pausedBefore(pauses, start, start + 35_000) === 10_000);
t('active clock at 50 s is 35 s', activeTakeMs(start, start + 50_000, pauses) === 35_000);
t('active clock stands still while paused', activeTakeMs(start, start + 61_000, pauses) === activeTakeMs(start, start + 62_000, pauses));
t('active clock never negative', activeTakeMs(start, start - 5, []) === 0);

const cuts = takeCuts(start, pauses);
t('first cut at 10 s, 5 s long', cuts[0].atSec === 10 && cuts[0].durationSec === 5);
t('second cut at 25 s of the finished take, 10 s long', cuts[1].atSec === 25 && cuts[1].durationSec === 10);
t('third cut at 45 s', cuts[2].atSec === 45 && cuts[2].durationSec === 2);
t('a pause before the take is ignored', takeCuts(start, [{ from: 0, to: 50 }]).length === 0);

const base = { recordingActive: true, activeTakeId: 'take-1', takeId: 'take-1', pausedAt: null, pauseCount: 0 };
t('may pause a running take', pauseVerdict(base, 'pause').ok);
t('cannot pause when not recording', !pauseVerdict({ ...base, recordingActive: false }, 'pause').ok);
t('cannot pause another take', !pauseVerdict({ ...base, takeId: 'take-2' }, 'pause').ok);
t('cannot pause twice', !pauseVerdict({ ...base, pausedAt: 5 }, 'pause').ok);
t('cannot resume what is not paused', !pauseVerdict(base, 'resume').ok);
t('may resume a paused take', pauseVerdict({ ...base, pausedAt: 5 }, 'resume').ok);
t('pause count is bounded', !pauseVerdict({ ...base, pauseCount: 200 }, 'pause').ok);

if (failed) {
  process.stdout.write(`\n${failed} check(s) failed\n`);
  process.exit(1);
}
process.stdout.write('\nall take-pause checks passed\n');
