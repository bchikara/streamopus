// Standalone check for the webinar attendee analytics rules (utils/attendeeAnalytics.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/attendee-analytics.check.ts
//
// Asserts: the engagement score (watch share up to 60, replay at half weight, 5 points an action
// up to 40, capped at 100, 0 for no-shows), attended = any live watch, rows sorted by score,
// the summary funnel (registered, attended, replay, rate, averages, totals), the peak from join
// and leave times (touching stretches, a gap), and per-attendee poll/Q&A counts by attendee key.
// Needs nothing running.

import {
  SCORE_EXPLAINED, engagementScore, interactCounts, peakFromStretches, rowsOf, summaryOf, type AttendeeFacts,
} from '../attendeeAnalytics';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const none = { chat: 0, questions: 0, upvotes: 0, votes: 0, hands: 0 };
const SHOW = 3600;

check(engagementScore({ liveSec: 0, replaySec: 0, ...none }, SHOW) === 0, 'no-show scores 0');
check(engagementScore({ liveSec: SHOW, replaySec: 0, ...none }, SHOW) === 60, 'whole show, no actions = 60');
check(engagementScore({ liveSec: SHOW / 2, replaySec: 0, ...none }, SHOW) === 30, 'half the show = 30');
check(engagementScore({ liveSec: 0, replaySec: SHOW, ...none }, SHOW) === 30, 'replay counts half');
check(engagementScore({ liveSec: 0, replaySec: 0, ...none, chat: 2, votes: 1 }, SHOW) === 15, '5 points an action');
check(engagementScore({ liveSec: SHOW * 2, replaySec: 0, ...none, chat: 50 }, SHOW) === 100, 'capped at 100');
check(engagementScore({ liveSec: 100, replaySec: 0, ...none }, 0) === 0, 'no show length: watch part is 0');
check(/60 points/.test(SCORE_EXPLAINED) && /40 points/.test(SCORE_EXPLAINED), 'formula is written out');

const f = (id: string, o: Partial<AttendeeFacts>): AttendeeFacts => ({
  id, name: id, email: `${id}@example.test`, registeredAt: 0, liveSec: 0, replaySec: 0, joinedAt: null, leftAt: null, replayFirstAt: null, ...none, ...o,
});
const rows = rowsOf([
  f('ana', { liveSec: 3600, joinedAt: 1000, leftAt: 3_601_000, chat: 3 }),
  f('sam', { liveSec: 1800, joinedAt: 1_800_000, leftAt: 3_600_000 }),
  f('lee', { replaySec: 1200, replayFirstAt: 9_000_000 }),
  f('kim', { joinedAt: 5000, leftAt: 5000 }),
  f('bob', {}),
], SHOW);
check(rows.map((r) => r.id).join(',') === 'ana,sam,lee,bob,kim' && rows[0].score === 75, 'sorted by score, best first', rows.map((r) => [r.id, r.score]));
check(rows.find((r) => r.id === 'kim')?.attended === true, 'a first beat without credit still counts as attended');
check(rows.find((r) => r.id === 'lee')?.attended === false && rows.find((r) => r.id === 'lee')?.replay === true, 'replay only is not attended live');

const s = summaryOf(rows, { showSec: SHOW, peak: 2, peakAt: 1_800_000 });
check(s.registered === 5 && s.attended === 3 && s.replayViewers === 1 && s.reached === 4, 'funnel counts', s);
check(s.attendanceRate === 60, 'attendance rate', s.attendanceRate);
check(s.avgLiveMinutes === 30, 'average live minutes of attendees', s.avgLiveMinutes);
check(s.totals.chat === 3 && s.showMinutes === 60, 'totals and show length');
check(summaryOf([], { showSec: 0, peak: 0, peakAt: null }).attendanceRate === 0, 'empty webinar is all zeros');

const p = peakFromStretches([{ from: 0, to: 100 }, { from: 50, to: 150 }, { from: 100, to: 200 }, { from: 300, to: 400 }]);
check(p.peak === 3 && p.at === 100, 'three overlap at 100 (touching ends count)', p);
check(peakFromStretches([]).peak === 0, 'no stretches, no peak');

const c = interactCounts({
  questions: [{ authorId: 'reg-a', upvoters: ['reg-b', 'reg-c'] }, { authorId: 'reg-b', upvoters: ['reg-a'] }, { authorId: 'host', upvoters: [] }],
  polls: [{ votes: { 'reg-a': ['o1'], 'reg-b': ['o2'] } }, { votes: { 'reg-a': ['o1'] } }],
});
check(c.get('reg-a')?.questions === 1 && c.get('reg-a')?.upvotes === 1 && c.get('reg-a')?.votes === 2, 'counts for one attendee', c.get('reg-a'));
check(c.get('reg-c')?.upvotes === 1 && c.get('reg-c')?.questions === 0, 'an upvote alone counts');

process.stdout.write(`attendee-analytics: ${pass} passed, ${fail} failed\n`);
if (fail) process.exit(1);
