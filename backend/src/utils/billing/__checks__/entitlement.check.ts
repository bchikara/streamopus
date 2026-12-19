/**
 * The trial and plans (owner decision 2026-12-19): who may do what
 * (utils/billing/entitlement.ts), the trial emails' windows
 * (utils/billing/trialMail.ts), the "Made with Cue" rules and the plan
 * numbers' margins. Pure: no database, no env.
 *
 *   run: npx tsx src/utils/billing/__checks__/entitlement.check.ts
 */
import { PAID_PLAN_IDS, PLANS, TRIAL } from '../../../config/plans';
import { accessOf, featureRefusal, readOnlyMessage, refusalFor, trialEndFrom, type GatedAction } from '../entitlement';
import { cleanupDueNow, trialMailDue } from '../trialMail';
import { badgeShown, mayHideBadge } from '../../growthRules';
import { badgeAss, BADGE_TEXT } from '../../clipBadge';
import { accessView } from '../billingSummary';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

const DAY = 86_400_000;
const t0 = new Date('2027-01-10T12:00:00Z');
const ago = (d: number) => new Date(t0.getTime() - d * DAY);
const ahead = (d: number) => new Date(t0.getTime() + d * DAY);
const ACTIONS: GatedAction[] = ['record', 'live', 'export', 'publish', 'ai', 'invite', 'upload', 'schedule'];

// Trial active.
const fresh = accessOf({ trialEndsAt: trialEndFrom(t0) }, t0, 7);
check(fresh.state === 'trial' && fresh.planId === 'trial' && fresh.daysLeft === 14, 'a new account is on a 14-day trial', fresh);
check(ACTIONS.every((a) => refusalFor(fresh, a, true) === null), 'the trial may do everything');
const lastDay = accessOf({ trialEndsAt: new Date(t0.getTime() + 3_600_000) }, t0, 7);
check(lastDay.state === 'trial' && lastDay.daysLeft === 1, 'an hour left is the last day, never 0 days');
// Older account, never seen since the release: a full trial, not started.
const legacy = accessOf({ plan: 'free' }, t0, 7);
check(legacy.state === 'trial' && legacy.daysLeft === TRIAL.days && legacy.trialEndsAt === null, 'migration: an older free account counts as a full trial until its first sign-in', legacy);

// Trial expired.
const ended = accessOf({ trialEndsAt: ago(1) }, t0, 7);
check(ended.state === 'read-only' && ended.planId === 'free' && ended.reason === 'trial-ended', 'after the trial without paying: read-only', ended);
check(ended.keptUntil?.getTime() === ago(1).getTime() + TRIAL.keepDays * DAY, 'files kept 90 days from the trial end');
check(ACTIONS.every((a) => refusalFor(ended, a, true)?.code === 'read-only'), 'read-only refuses every gated action');
check(ACTIONS.every((a) => refusalFor(ended, a, false) === null), 'without USAGE_ENFORCE nothing is refused');
check(/trial has ended/.test(readOnlyMessage('export', 'trial-ended')) && /watch and download/.test(readOnlyMessage('export', 'trial-ended')), 'the refusal says why and that nothing is lost');
check(PLANS.free.readOnly && !PLANS.trial.readOnly && PAID_PLAN_IDS.every((p) => !PLANS[p].readOnly), 'only the read-only row is read-only');

// Paid, per plan; a paid plan wins over an ended trial.
for (const p of PAID_PLAN_IDS) {
  const a = accessOf({ trialEndsAt: ago(30), billing: { status: 'active', plan: p, subscriptionId: 'sub_1' } }, t0, 7);
  check(a.state === 'paid' && a.planId === p && ACTIONS.every((x) => refusalFor(a, x, true) === null), `paid ${p}: everything allowed`, a);
}
check(accessOf({ plan: 'pro', trialEndsAt: ago(30) }, t0, 7).planId === 'pro', 'a plan set by staff counts as paid');
check(accessOf({ trialEndsAt: ago(30), comp: { plan: 'business', until: ahead(5) } }, t0, 7).planId === 'business', 'an active comp counts as paid');
check(accessOf({ trialEndsAt: ago(30), comp: { plan: 'business', until: ago(1) } }, t0, 7).state === 'read-only', 'an ended comp does not');
const pastDue = { status: 'past_due' as const, plan: 'creator' as const, subscriptionId: 'sub_1', pastDueSince: ago(3) };
check(accessOf({ trialEndsAt: ago(60), billing: pastDue }, t0, 7).state === 'paid', 'past due keeps the plan through the grace period');
check(accessOf({ trialEndsAt: ago(60), billing: { ...pastDue, pastDueSince: ago(8) } }, t0, 7).state === 'read-only', 'after the grace period: read-only');
// A canceled subscriber without a trial date never gets a fresh trial.
const lapsed = accessOf({ billing: { status: 'canceled', plan: 'pro', subscriptionId: 'sub_1', currentPeriodEnd: ago(2) } }, t0, 7);
check(lapsed.state === 'read-only' && lapsed.reason === 'plan-ended', 'a plan that ended is read-only, not a new trial', lapsed);
check(/plan has ended/.test(readOnlyMessage('record', 'plan-ended')), 'the plan-ended refusal says the plan ended');
check(accessView({ trialEndsAt: ago(1) }, 7, t0).state === 'read-only', 'the summary carries the same access');

// Features per plan.
check(featureRefusal(PLANS.creator, 'autopilot', true)?.code === 'plan-feature', 'Creator has no autopilot');
check(featureRefusal(PLANS.pro, 'autopilot', true) === null && featureRefusal(PLANS.business, 'autopilot', true) === null, 'Pro and Business have autopilot');
check(featureRefusal(PLANS.pro, 'webinars', true)?.code === 'plan-feature' && featureRefusal(PLANS.business, 'webinars', true) === null, 'webinars are Business');
check(featureRefusal(PLANS.trial, 'autopilot', true) === null && featureRefusal(PLANS.trial, 'webinars', true) === null && PLANS.trial.largeMeetings, 'the trial has everything');
check(featureRefusal(PLANS.creator, 'autopilot', false) === null, 'features are not refused without USAGE_ENFORCE');
check(PLANS.creator.maxQuality === '1080p' && PLANS.pro.maxQuality === '4k', '4K starts at Pro');
check(PLANS.business.whiteLabel && !PLANS.pro.whiteLabel && !PLANS.creator.whiteLabel && !PLANS.trial.whiteLabel, 'white label is Business only');

// Prices and caps: one place, the owner's prices, healthy margin with every cap used.
check(PLANS.creator.price === 29 && PLANS.creator.yearlyMonthly === 24 && PLANS.pro.price === 49 && PLANS.pro.yearlyMonthly === 39 && PLANS.business.price === 99 && PLANS.business.yearlyMonthly === 79, 'prices as the owner set them');
const cost = (id: 'creator' | 'pro' | 'business') => PLANS[id].streamHours * 1.0 + PLANS[id].aiHours * 0.35 + PLANS[id].storageGb * 0.0185;
for (const p of PAID_PLAN_IDS) check(cost(p) <= PLANS[p].price * 0.55, `${p}: at least 45% margin with every cap used (cost report units)`, cost(p));
check(PAID_PLAN_IDS.every((p, i) => i === 0 || (PLANS[p].streamHours > PLANS[PAID_PLAN_IDS[i - 1]].streamHours && PLANS[p].aiHours > PLANS[PAID_PLAN_IDS[i - 1]].aiHours)), 'hours grow with the plan');
check(PLANS.trial.streamHours * 1.0 + PLANS.trial.aiHours * 0.35 + PLANS.trial.storageGb * 0.0185 < 6, 'a trial account costs at most about $5 even used in full');

// Trial emails: once each, in their windows.
const mailAt = (end: Date, now: Date, cleanup = false) => trialMailDue(accessOf({ trialEndsAt: end }, now, 7), now, cleanup)?.kind ?? null;
check(mailAt(ahead(14), t0) === 'trial_started', 'trial started');
check(mailAt(ahead(10), t0) === null, 'nothing mid-trial');
check(mailAt(ahead(2.5), t0) === 'trial_three_days', '3 days left');
check(mailAt(ahead(0.5), t0) === 'trial_ends_tomorrow', 'ends tomorrow');
check(mailAt(ago(0.1), t0) === 'trial_ended', 'ended: read-only');
check(mailAt(ago(20), t0) === null, 'no late ended email');
const warnEnd = ago(TRIAL.keepDays - 3);
check(mailAt(warnEnd, t0) === null && mailAt(warnEnd, t0, true) === 'readonly_cleanup_warning', 'cleanup warning only when READONLY_CLEANUP is on, 7 days before');
check(!cleanupDueNow(accessOf({ trialEndsAt: warnEnd }, t0, 7), t0, true), 'not moved before the 90 days');
check(cleanupDueNow(accessOf({ trialEndsAt: ago(TRIAL.keepDays + 1) }, t0, 7), t0, true) && !cleanupDueNow(accessOf({ trialEndsAt: ago(TRIAL.keepDays + 1) }, t0, 7), t0, false), 'moved after 90 days, only when on');
check(trialMailDue(accessOf({ trialEndsAt: ahead(2.5), billing: { status: 'active', plan: 'pro', subscriptionId: 's' } }, t0, 7), t0, true) === null, 'a paying account gets no trial email');

// Made with Cue: forced on the trial and read-only, optional when paid.
check(badgeShown('trial', true) && badgeShown('free', true) && !mayHideBadge('trial') && !mayHideBadge('free'), 'the trial and read-only always carry the badge');
check(mayHideBadge('creator') && !badgeShown('creator', true) && badgeShown('creator', false), 'a paid plan may hide it');
check(PLANS.trial.watermark && !PLANS.creator.watermark, 'trial clips are marked, paid clips are not');
const ass = badgeAss({ width: 1080, height: 1920 }, 30.5);
check(ass.includes(BADGE_TEXT) && ass.includes('0:00:30.50') && ass.includes('PlayResY: 1920'), 'the clip label covers the clip at its size', ass);

process.stdout.write(`entitlement: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
