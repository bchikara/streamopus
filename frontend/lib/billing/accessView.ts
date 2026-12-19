/**
 * What the trial and read-only banners and the upgrade dialog say, worked out
 * only from the account's access (GET /api/billing/access, backend
 * utils/billing/entitlement.ts). Pure; checked in
 * lib/billing/__checks__/access-view.check.mjs.
 *
 * Pattern (Loom's and Descript's trial bars): one calm line with the days
 * left and one action, never red; once the trial is over the line says what
 * still works before what stopped, because nothing the person made is lost.
 */

export type AccessState = 'paid' | 'trial' | 'read-only';

export interface Access {
  state: AccessState;
  planId: string;
  trialEndsAt: string | null;
  daysLeft: number | null;
  reason: 'trial-ended' | 'plan-ended' | null;
  keptUntil: string | null;
}

/** Where every "Choose a plan" goes: Settings > Plan, with the plan cards and checkout. */
export const CHOOSE_PLAN_HREF = '/dashboard/settings?s=plan';

/** What a read-only account can still do, in the order people look for it. */
export const STILL_WORKS = ['Sign in and watch every recording', 'Download everything you made', 'Join other people\'s shows as a guest'];

export interface BannerView { kind: 'trial' | 'read-only'; text: string; cta: string; href: string }

const dateText = (iso: string | null): string => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '');

/** Days left from the server, or worked out from the end date when the server did not say. */
export function daysLeftOf(a: Access, now: Date): number | null {
  if (a.state !== 'trial') return null;
  if (typeof a.daysLeft === 'number') return Math.max(1, a.daysLeft);
  if (!a.trialEndsAt) return null;
  return Math.max(1, Math.ceil((new Date(a.trialEndsAt).getTime() - now.getTime()) / 86_400_000));
}

export function trialLine(a: Access, now: Date): string | null {
  const left = daysLeftOf(a, now);
  if (left === null) return null;
  return left === 1 ? 'Last day of your trial' : `${left} days left in your trial`;
}

export function readOnlyLine(a: Pick<Access, 'reason'>): string {
  const why = a.reason === 'plan-ended' ? 'Your plan has ended.' : 'Your trial has ended.';
  return `${why} Your account is read-only: you can watch and download everything. Choose a plan to record, go live, export and publish again.`;
}

/** "Your files are kept until March 19, 2027." or null when the server gave no date. */
export function keptLine(a: Pick<Access, 'keptUntil'>): string | null {
  return a.keptUntil ? `Your files are kept until at least ${dateText(a.keptUntil)}.` : null;
}

/**
 * The banner for `a`, or null. `includeTrial` is false outside Today: the
 * days-left line is shown on Today and in Settings, the read-only line
 * everywhere in the app.
 */
export function bannerOf(a: Access | null | undefined, now: Date, includeTrial: boolean): BannerView | null {
  if (!a) return null;
  if (a.state === 'read-only') return { kind: 'read-only', text: readOnlyLine(a), cta: 'Choose a plan', href: CHOOSE_PLAN_HREF };
  if (a.state === 'trial' && includeTrial) {
    const line = trialLine(a, now);
    return line ? { kind: 'trial', text: line, cta: 'Choose a plan', href: CHOOSE_PLAN_HREF } : null;
  }
  return null;
}

/** Settings > Plan's line under the plan name for the trial and read-only states. */
export function planStatusLine(a: Access, now: Date): string | null {
  if (a.state === 'trial') {
    const line = trialLine(a, now);
    if (!line) return null;
    const ends = a.trialEndsAt ? ` It ends on ${dateText(a.trialEndsAt)}.` : '';
    return `${line}.${ends} Everything is on within the trial's hours; no card needed until you choose a plan.`;
  }
  if (a.state === 'read-only') return [readOnlyLine(a), keptLine(a)].filter(Boolean).join(' ');
  return null;
}
