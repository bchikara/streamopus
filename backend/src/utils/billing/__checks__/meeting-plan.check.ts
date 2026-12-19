/**
 * A meeting's plan rules (utils/billing/meetingPlan.ts, docs/PRICING.md
 * "Meetings"): the size per plan, who is never refused, admitting from the
 * waiting room, and what may run by itself after a meeting. Pure.
 *
 *   run: npx tsx src/utils/billing/__checks__/meeting-plan.check.ts
 */
import { PAID_PLAN_IDS, PLANS, SMALL_MEETING_MAX } from '../../../config/plans';
import { admitRoom, meetingAutomation, meetingFullForHost, meetingSeat, MEETING_FULL_GUEST } from '../meetingPlan';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

// The numbers: every plan holds at least the small size; large meetings (Business, trial) hold 100+; bigger plans hold more.
check(Object.values(PLANS).every((p) => p.meetingMaxParticipants >= SMALL_MEETING_MAX), 'every plan holds a small meeting');
check(Object.values(PLANS).every((p) => p.largeMeetings === p.meetingMaxParticipants >= 100), 'large meetings = 100 or more people');
check(PLANS.creator.meetingMaxParticipants < PLANS.pro.meetingMaxParticipants && PLANS.pro.meetingMaxParticipants < PLANS.business.meetingMaxParticipants, 'Creator < Pro < Business');
check(PLANS.trial.meetingMaxParticipants <= PLANS.business.meetingMaxParticipants && PLANS.trial.meetingMaxParticipants > PLANS.pro.meetingMaxParticipants, 'the trial is Business-lite');
check(PAID_PLAN_IDS.every((id) => PLANS[id].autopilot === (id !== 'creator')) && PLANS.trial.autopilot && !PLANS.free.autopilot, 'autopilot: Pro, Business, trial; not Creator or read-only');

// Size.
const meeting = (role: 'host' | 'producer' | 'guest' | null, othersPresent: number, cap: number | null) => meetingSeat({ kind: 'meeting', role, othersPresent, cap });
for (const id of ['creator', 'pro', 'trial', 'business'] as const) {
  const cap = PLANS[id].meetingMaxParticipants;
  check(meeting('guest', cap - 1, cap) === 'enter' && meeting('guest', cap, cap) === 'full', `${id}: the ${cap}th person gets in, the next is told it is full`);
  check(meeting('host', cap + 5, cap) === 'enter' && meeting('producer', cap + 5, cap) === 'enter', `${id}: the host and co-hosts always get in`);
}
check(meeting(null, 10, 10) === 'full', 'someone with no seat yet (a new guest) is counted');
check(meeting('guest', 50, null) === 'enter', 'USAGE_ENFORCE off: no limit');
check(meeting('guest', 0, 0) === 'full' && meeting('host', 0, 0) === 'enter', 'no payer (cap 0): nobody new, the host still in');
check(meetingSeat({ kind: 'show', role: 'guest', othersPresent: 500, cap: 10 }) === 'enter', 'shows are never limited here');
// Someone already in is never counted against themselves: the caller leaves themselves out of othersPresent.
check(meeting('guest', 9, 10) === 'enter', 'already in at 10 of 10 (9 others): a reconnect gets back in');

// Admitting.
check(admitRoom(8, 10, 5) === 2 && admitRoom(10, 10, 3) === 0 && admitRoom(12, 10, 3) === 0, 'admit fills the room up to the cap only');
check(admitRoom(300, null, 4) === 4, 'admit without enforcement: everyone asked');

// Words.
check(MEETING_FULL_GUEST === 'This meeting is full.', 'the guest line says nothing about plans');
const hostLine = meetingFullForHost(PLANS.creator);
check(hostLine.includes('Creator meetings hold up to 10 people') && /Choose a plan/.test(hostLine), 'the host line says why and what to do', hostLine);
check(meetingFullForHost(PLANS.trial).includes('meetings on the trial hold up to 100'), 'the trial\'s line names the trial');
check(/Choose a plan/.test(meetingFullForHost(null)), 'no payer: still a way forward');

// What runs by itself after a meeting.
const auto = (enforced: boolean, hasPayer: boolean, id: keyof typeof PLANS | null, state: 'paid' | 'trial' | 'read-only' | null) =>
  meetingAutomation({ enforced, hasPayer, state, plan: id ? PLANS[id] : null });
check(auto(true, true, 'pro', 'paid') === 'full' && auto(true, true, 'business', 'paid') === 'full' && auto(true, true, 'trial', 'trial') === 'full', 'Pro, Business and the trial: autopilot runs');
check(auto(true, true, 'creator', 'paid') === 'manual-only', 'Creator: manual only');
check(auto(true, true, 'free', 'read-only') === 'none', 'read-only: nothing automatic');
check(auto(true, false, null, null) === 'none', 'no payer: nothing automatic (fail closed)');
check(auto(false, false, null, null) === 'full' && auto(false, true, 'creator', 'paid') === 'full', 'USAGE_ENFORCE off: no limit');

process.stdout.write(`meeting-plan: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
