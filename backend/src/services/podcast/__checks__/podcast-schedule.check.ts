// Check for podcast episode scheduling (../schedule.ts): publish now / at a time / draft, the
// limits on a schedule, when an episode is in the feed (never before its audio is stored; a
// scheduled one once its time passed even without the job), the database filter agreeing with
// isLive, and what a delayed publish job does when it wakes (only for the time it was made for).
//
//   run (from backend/):  npx tsx src/services/podcast/__checks__/podcast-schedule.check.ts
//
// Pure: nothing running.

import { choiceOf, dueAction, isLive, liveFilter, MIN_AHEAD_MS, planPublish, publishJobId, type ScheduleState } from '../schedule';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) { pass++; process.stdout.write(`  ok   ${name}\n`); }
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const now = new Date('2026-11-25T12:00:00Z');
const later = (ms: number) => new Date(now.getTime() + ms);

// 1. Choices from a body.
check(JSON.stringify(choiceOf('now', undefined)) === '{"mode":"now"}', 'publish now');
check(JSON.stringify(choiceOf('draft', 'x')) === '{"mode":"draft"}', 'draft ignores a time');
check(choiceOf('schedule', '2026-12-01T09:00:00Z')?.mode === 'schedule', 'schedule with a time');
check(choiceOf('schedule', 'not a date') === null && choiceOf('schedule', 5) === null && choiceOf('later', undefined) === null, 'bad choices refused');

// 2. Plans.
const nowPlan = planPublish({ mode: 'now' }, now);
check('status' in nowPlan && nowPlan.status === 'published' && nowPlan.publishAt?.getTime() === now.getTime() && nowPlan.delayMs === undefined, 'now: published at now, no job');
const draft = planPublish({ mode: 'draft' }, now);
check('status' in draft && draft.status === 'draft' && !draft.publishAt, 'draft: no time');
const sched = planPublish({ mode: 'schedule', at: later(3_600_000) }, now);
check('status' in sched && sched.status === 'scheduled' && sched.delayMs === 3_600_000, 'schedule: delayed job for the gap');
check('error' in planPublish({ mode: 'schedule', at: later(MIN_AHEAD_MS - 1) }, now), 'schedule too soon refused');
check('error' in planPublish({ mode: 'schedule', at: later(-5_000) }, now), 'schedule in the past refused');
check('error' in planPublish({ mode: 'schedule', at: later(400 * 86_400_000) }, now), 'schedule more than a year ahead refused');

// 3. In the feed or not.
const st = (s: Partial<ScheduleState>): ScheduleState => ({ status: 'published', mediaReady: true, ...s });
check(isLive(st({}), now), 'published with audio: live');
check(!isLive(st({ mediaReady: false }), now), 'published but audio not stored: not live');
check(!isLive(st({ status: 'draft' }), now), 'draft: not live');
check(!isLive(st({ status: 'scheduled', publishAt: later(1000) }), now), 'scheduled ahead: not live');
check(isLive(st({ status: 'scheduled', publishAt: later(-1000) }), now), 'scheduled time passed (job lost): live');
check(!isLive(st({ status: 'scheduled' }), now), 'scheduled without a time: not live');

// 4. The database filter says the same as isLive.
function matches(f: Record<string, unknown>, s: ScheduleState): boolean {
  if (f['media.state'] === 'ready' && !s.mediaReady) return false;
  return (f.$or as Array<Record<string, unknown>>).some((o) => o.status === s.status && (!o.publishAt || (!!s.publishAt && s.publishAt.getTime() <= ((o.publishAt as { $lte: Date }).$lte).getTime())));
}
const cases = [st({}), st({ mediaReady: false }), st({ status: 'draft' }), st({ status: 'scheduled', publishAt: later(1) }), st({ status: 'scheduled', publishAt: later(-1) }), st({ status: 'scheduled' })];
check(cases.every((c) => matches(liveFilter(now), c) === isLive(c, now)), 'liveFilter agrees with isLive on every case');

// 5. The delayed job.
const at = later(3_600_000);
check(dueAction({ status: 'scheduled', publishAt: at, mediaReady: true }, at.getTime()) === 'publish', 'job for the current time publishes');
check(dueAction({ status: 'scheduled', publishAt: at, mediaReady: false }, at.getTime()) === 'publish', 'job publishes even before audio is stored (feed still waits for it)');
check(dueAction({ status: 'scheduled', publishAt: later(7_200_000), mediaReady: true }, at.getTime()) === 'skip', 'moved schedule: old job skips');
check(dueAction({ status: 'draft', mediaReady: true }, at.getTime()) === 'skip', 'made a draft: job skips');
check(dueAction({ status: 'published', publishAt: at, mediaReady: true }, at.getTime()) === 'skip', 'already published: job skips');
check(publishJobId('e1', at) !== publishJobId('e1', later(1)) && publishJobId('e1', at) === publishJobId('e1', new Date(at)), 'job id per episode and time');

process.stdout.write(`\npodcast-schedule: ${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
