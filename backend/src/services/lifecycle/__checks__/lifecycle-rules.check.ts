/**
 * Lifecycle email rules (services/lifecycle/lifecycleRules.ts), the billing
 * reminder windows (services/billing/renewalRules.ts) and the lifecycle
 * email copy (lifecycleEmails.ts). Pure: no database, no env.
 *
 *   run: npx tsx src/services/lifecycle/__checks__/lifecycle-rules.check.ts
 */
import { reminderFor } from '../../billing/renewalRules';
import { lifecycleLinksFor, lifecycleMail } from '../lifecycleEmails';
import {
  activationDue, digestDue, isoWeek, lastWeek, renewalDue, TOPIC_OF, usageDue, winbackDue, LIFECYCLE_KINDS,
  type ActivationFacts, type Person,
} from '../lifecycleRules';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

const DAY = 86_400_000;
const now = new Date('2026-12-09T12:00:00Z');
const ago = (days: number) => new Date(now.getTime() - days * DAY);
const person = (days: number, over: Partial<Person> = {}): Person => ({ createdAt: ago(days), canMail: true, topicsOff: [], ...over });
const nothing: ActivationFacts = { take: false, session: false, guest: false };
const kinds = (d: Array<{ kind: string }>) => d.map((x) => x.kind).join();

// Activation: what the person has not done yet, inside its window.
check(kinds(activationDue(person(0.1), nothing, now)) === 'welcome', 'new account: welcome only');
check(kinds(activationDue(person(2), nothing, now)) === 'welcome,first_show', 'a day in, nothing recorded: record your first show');
check(kinds(activationDue(person(2), { ...nothing, session: true }, now)) === 'welcome', 'a session made: no first-show nudge');
check(kinds(activationDue(person(8), nothing, now)) === '', 'after a week: no welcome, no first-show nudge');
check(kinds(activationDue(person(5), { ...nothing, take: true, firstClipAt: ago(1) }, now)) === 'welcome,first_clips,invite_guest', 'recorded, clips found, never invited: clips ready and invite a guest');
check(!kinds(activationDue(person(5), { ...nothing, take: true, guest: true }, now)).includes('invite_guest'), 'a guest already invited: no invite nudge');
check(!kinds(activationDue(person(40), { ...nothing, take: true, firstClipAt: ago(20) }, now)).includes('first_clips'), 'old first clips are not news');
check(kinds(activationDue(person(400), { ...nothing, take: true, firstClipAt: ago(1) }, now)) === '', 'old accounts get no activation mail when this turns on');
check(activationDue(person(0.1), nothing, now).every((d) => d.key === 'once'), 'activation mail is once per account');

// Opt-outs and who can be mailed.
check(kinds(activationDue(person(2, { topicsOff: ['tips'] }), nothing, now)) === '', 'tips off: no activation mail');
check(kinds(activationDue(person(2, { canMail: false }), nothing, now)) === '', 'guests and unverified addresses: nothing');
check(LIFECYCLE_KINDS.every((k) => TOPIC_OF[k] !== undefined), 'every kind has a topic');

// Usage: 80% and 100%, once per month, the higher wins.
const m = (used: number) => [{ name: 'AI hours', used, limit: 100 }, { name: 'Storage', used: 10, limit: 100 }];
check(usageDue(person(30), m(79), '2026-12').length === 0, 'under 80%: nothing');
check(kinds(usageDue(person(30), m(80), '2026-12')) === 'usage_near' && usageDue(person(30), m(80), '2026-12')[0].key === '2026-12', '80%: near, keyed by month');
check(kinds(usageDue(person(30), m(120), '2026-12')) === 'usage_reached', 'over the limit: reached only');
check(usageDue(person(30, { topicsOff: ['usage'] }), m(120), '2026-12').length === 0, 'usage alerts off: nothing');
check(usageDue(person(30), [{ name: 'x', used: 5, limit: 0 }], '2026-12').length === 0, 'no limit: no alert');

// Digest: weekly, skipped when empty.
check(digestDue(person(30), { clips: 0, posts: 0, views: 900 }, '2026-W49').length === 0, 'nothing made or posted: no digest');
check(kinds(digestDue(person(30), { clips: 2, posts: 0, views: 0 }, '2026-W49')) === 'digest', 'clips made: digest');
check(digestDue(person(30, { topicsOff: ['digest'] }), { clips: 2, posts: 1, views: 0 }, 'k').length === 0, 'digest off: nothing');
const w = lastWeek(now);
check(w.from.toISOString() === '2026-11-30T00:00:00.000Z' && w.to.toISOString() === '2026-12-07T00:00:00.000Z' && w.key === '2026-W49', 'last week is Monday to Monday, UTC', w);
check(isoWeek(new Date('2027-01-01T00:00:00Z')) === '2026-W53' && isoWeek(new Date('2026-01-01T00:00:00Z')) === '2026-W01', 'ISO weeks across the new year');

// Win-back: 30 days quiet, once, only when activity was recorded.
check(winbackDue(person(100), undefined, now).length === 0, 'no recorded activity: no win-back');
check(winbackDue(person(100), ago(29), now).length === 0 && kinds(winbackDue(person(100), ago(31), now)) === 'winback', '30 days quiet: one win-back');
check(winbackDue(person(400), ago(200), now).length === 0, 'gone long ago: left alone');

// Billing reminders: 7 days before yearly, 3 before monthly and trials, none when cancelled.
const inDays = (d: number) => new Date(now.getTime() + d * DAY);
check(reminderFor({ status: 'active', interval: 'year', plan: 'pro', currentPeriodEnd: inDays(6.5) }, now)?.notice.kind === 'renewal_reminder', 'yearly: 7 days ahead');
check(reminderFor({ status: 'active', interval: 'year', plan: 'pro', currentPeriodEnd: inDays(8) }, now) === null, 'yearly: not 8 days ahead');
check(reminderFor({ status: 'active', interval: 'month', plan: 'pro', currentPeriodEnd: inDays(4) }, now) === null && reminderFor({ status: 'active', interval: 'month', plan: 'pro', currentPeriodEnd: inDays(2.5) }, now) !== null, 'monthly: 3 days ahead');
check(reminderFor({ status: 'active', interval: 'month', plan: 'pro', currentPeriodEnd: inDays(2), cancelAtPeriodEnd: true }, now) === null, 'cancelled: no reminder, nothing will be charged');
check(reminderFor({ status: 'trialing', plan: 'creator', trialEnd: inDays(2), currentPeriodEnd: inDays(2) }, now)?.notice.kind === 'trial_ending', 'trial ending in 3 days');
check(reminderFor({ status: 'past_due', interval: 'month', currentPeriodEnd: inDays(2) }, now) === null, 'past due: the dunning emails speak, not this');
check(!renewalDue(inDays(0.02), 3, now) && !renewalDue(inDays(-1), 3, now), 'never after the charge or in its last hour');

// Copy: one action each, the footer says how to stop it.
const L = lifecycleLinksFor('https://app.cue.example/');
const digest = lifecycleMail({ kind: 'digest', numbers: { clips: 3, posts: 2, views: 1200 }, week: '2026-W49' }, 'Sam Rivera', L);
check(digest.subject === 'Your week on Cue: 3 clips, 2 posts' && digest.text.includes('1,200') && digest.text.includes(L.prefs), 'digest: numbers and the preferences link', digest.text);
const reached = lifecycleMail({ kind: 'usage_reached', meters: [{ name: 'Storage', used: 120, limit: 100 }], plan: 'Creator', resets: 'January 1' }, undefined, L);
check(reached.text.includes('120% used') && /never stopped/.test(reached.text) && /Nothing you made is touched/.test(reached.text), 'usage reached: calm, nothing deleted or stopped', reached.text);
check(LIFECYCLE_KINDS.filter((k) => !k.startsWith('usage') && k !== 'digest').every((k) => lifecycleMail({ kind: k as 'welcome' }, 'A', L).html.includes('Manage email preferences')), 'every lifecycle email links to the preferences');

process.stdout.write(`lifecycle-rules: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
