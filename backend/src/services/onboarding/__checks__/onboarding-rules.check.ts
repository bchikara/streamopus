/**
 * Onboarding rules (services/onboarding/onboardingRules.ts): which answers
 * are accepted, the update they make, booked versus "Record now" sessions,
 * and which activation milestones still need storing. Pure: no database.
 *
 *   run: npx tsx src/services/onboarding/__checks__/onboarding-rules.check.ts
 */
import { isPlannedSession, missingActivation, parsePatch, patchUpdate, shouldAsk } from '../onboardingRules';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

// Answers.
check(JSON.stringify(parsePatch({ making: 'podcast', company: 'guests' }).value) === '{"making":"podcast","company":"guests"}', 'both answers accepted');
check(Boolean(parsePatch({ making: 'radio' }).error), 'unknown making refused');
check(Boolean(parsePatch({ company: { $ne: 1 } }).error), 'operators refused');
check(Boolean(parsePatch({ skip: 'yes' }).error) && Boolean(parsePatch({ skip: false }).error), 'flags must be true');
check(Boolean(parsePatch({}).error) && Boolean(parsePatch(null).error) && Boolean(parsePatch([1]).error), 'empty, null and arrays refused');
check(parsePatch({ dismissChecklist: true }).value?.dismissChecklist === true, 'dismiss accepted');

// Updates.
const now = new Date('2026-11-25T10:00:00Z');
const answer = patchUpdate({ making: 'live', company: 'solo' }, now);
check(answer.$set['onboarding.making'] === 'live' && answer.$set['onboarding.company'] === 'solo' && answer.$set['onboarding.answeredAt'] === now, 'answers stamp answeredAt');
check(patchUpdate({ skip: true }, now).$set['onboarding.skippedAt'] === now && !('onboarding.answeredAt' in patchUpdate({ skip: true }, now).$set), 'skip stamps skippedAt only');
check(patchUpdate({ showChecklist: true }, now).$unset['onboarding.checklistDismissedAt'] === '', 'show again clears the dismissal');

// Who is asked.
check(shouldAsk({ startedAt: now }), 'a new account is asked');
check(!shouldAsk(undefined) && !shouldAsk({}), 'an account from before onboarding is never asked');
check(!shouldAsk({ startedAt: now, answeredAt: now }) && !shouldAsk({ startedAt: now, skippedAt: now }), 'answered or skipped is not asked again');

// Booked sessions.
const made = new Date('2026-11-25T10:00:00Z');
check(isPlannedSession({ invitees: [{ email: 'a@b.c' }], createdAt: made }), 'invitees make a booking');
check(!isPlannedSession({ invitees: [{}], status: 'cancelled', createdAt: made }), 'a cancelled booking does not count');
check(!isPlannedSession({ date: new Date('2026-11-25T00:00:00Z'), startTime: '10:05', timezone: 'UTC', createdAt: made, invitees: [] }), 'record now (starts 5 min after it was made) is not a booking');
check(isPlannedSession({ date: new Date('2026-11-25T00:00:00Z'), startTime: '14:00', timezone: 'UTC', createdAt: made, invitees: [] }), 'four hours ahead is a booking');
check(!isPlannedSession({ date: new Date('2026-11-25T00:00:00Z'), startTime: '05:10', timezone: 'America/New_York', createdAt: made, invitees: [] }), 'local time read in its zone (05:10 New York is 10:10 UTC)');
check(isPlannedSession({ date: new Date('2026-11-25T00:00:00Z'), startTime: '06:00', timezone: 'America/New_York', createdAt: made, invitees: [] }), '06:00 New York is 50 min ahead');

// Activation backfill.
const a = new Date('2026-11-01T00:00:00Z');
const b = new Date('2026-11-02T00:00:00Z');
const miss = missingActivation({ firstTakeAt: a }, { firstTakeAt: b, firstLiveAt: b });
check(!miss.firstTakeAt && miss.firstLiveAt === b, 'only milestones not stored yet are written', miss);
check(Object.keys(missingActivation(undefined, {})).length === 0, 'nothing seen, nothing written');

process.stdout.write(`${failed ? 'FAIL' : 'ok'} onboarding-rules: ${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
