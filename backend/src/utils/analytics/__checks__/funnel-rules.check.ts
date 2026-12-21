/**
 * The trial funnel's pure rules (utils/analytics/funnelRules.ts): which event
 * marks which step, the day-7 window, Monday weeks, medians, and that every
 * funnel event is a catalogue event. Pure: no database.
 *
 *   run: npx tsx src/utils/analytics/__checks__/funnel-rules.check.ts
 */
import { EVENTS } from '../catalogue';
import { DAY_MS, FUNNEL_EVENTS, STEPS, buildFunnel, isDay7, median, milestonesOf, weekOf } from '../funnelRules';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

for (const e of FUNNEL_EVENTS) check(Object.prototype.hasOwnProperty.call(EVENTS, e), `${e} is a catalogue event`);
check(STEPS.length === 9 && STEPS[0].id === 'signed_up' && STEPS[8].id === 'paid', 'nine steps, sign-up to paid');

check(same(milestonesOf('email_verified', {}).fields, ['verifiedAt']), 'verified');
check(same(milestonesOf('recording_finished', { minutes: 3 }).fields, ['contentAt']) && same(milestonesOf('media_added', { video: false }).fields, ['contentAt']), 'recording or upload');
check(same(milestonesOf('post_scheduled', { posts: 2 }).fields, ['postAt']) && same(milestonesOf('post_published', { platform: 'x', inbox: false }).fields, ['postAt']), 'scheduled or published');
check(same(milestonesOf('invite_sent', { people: 1, role: 'guest' }).fields, ['inviteAt']) && !milestonesOf('invite_sent', { people: 1, role: 'producer' }).fields.length, 'guest invites only');
check(same(milestonesOf('invite_link_copied', { role: 'guest' }).fields, ['inviteAt']), 'a copied guest link counts');
check(same(milestonesOf('plan_changed', { from: 'trial', to: 'creator', upgrade: true }), { fields: ['paidAt'], paidPlan: 'creator' }), 'trial to Creator is paid');
check(!milestonesOf('plan_changed', { from: 'creator', to: 'pro', upgrade: true }).fields.length, 'paid to paid is not a new paid step');
check(same(milestonesOf('plan_changed', { from: 'pro', to: 'free', upgrade: false }).fields, ['readOnlyAt']), 'a plan back to free is read-only');
check(same(milestonesOf('went_read_only', { reason: 'trial_ended' }).fields, ['readOnlyAt']), 'went read-only');
check(!milestonesOf('studio_created', {}).fields.length, 'other events only count as activity');

const s = new Date('2026-12-01T10:00:00Z');
check(!isDay7(s, new Date(s.getTime() + 6.9 * DAY_MS)) && isDay7(s, new Date(s.getTime() + 7 * DAY_MS)) && !isDay7(s, new Date(s.getTime() + 14 * DAY_MS)), 'day 7 window is days 7 to 13');
check(weekOf(new Date('2026-12-20T23:00:00Z')) === '2026-12-14' && weekOf(new Date('2026-12-14T00:00:00Z')) === '2026-12-14', 'weeks start on Monday, UTC');
check(median([]) === null && median([3, 1, 2]) === 2 && median([1, 4]) === 2.5, 'median');

const empty = buildFunnel([], new Date());
check(empty.total === 0 && empty.steps.every((x) => x.reached === 0 && x.share === 0) && empty.topDrop === null && empty.cohorts.length === 0, 'no rows: zeros');

process.stdout.write(`\n${passed}/${passed + failed} passed\n`);
if (failed) process.exit(1);
