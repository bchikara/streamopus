import { TRIAL } from '../../config/plans';
import type { Access } from './entitlement';

/**
 * Which trial email is due, pure (checked by __checks__/entitlement.check.ts).
 * Five account emails, each once per trial (the key is the trial's end):
 * started, 3 days left, ends tomorrow, ended (read-only), and, only when the
 * owner turned READONLY_CLEANUP on, the warning 7 days before a read-only
 * account's files move to the Trash. Windows keep a late pass from sending a
 * stale email: a pass that missed "3 days left" by a day says nothing.
 */

export type TrialMailKind = 'trial_started' | 'trial_three_days' | 'trial_ends_tomorrow' | 'trial_ended' | 'readonly_cleanup_warning';

export interface TrialMailDue { kind: TrialMailKind; key: string }

const DAY = 86_400_000;

export function trialMailDue(a: Access, now: Date, cleanupOn: boolean): TrialMailDue | null {
  if (!a.trialEndsAt) return null;
  const key = a.trialEndsAt.toISOString();
  const left = a.trialEndsAt.getTime() - now.getTime();
  if (a.state === 'trial') {
    if (left <= DAY) return { kind: 'trial_ends_tomorrow', key };
    if (left <= 3 * DAY && left > 2 * DAY) return { kind: 'trial_three_days', key };
    if (left > (TRIAL.days - 2) * DAY) return { kind: 'trial_started', key };
    return null;
  }
  if (a.state !== 'read-only' || a.reason !== 'trial-ended') {
    return a.state === 'read-only' ? cleanupDue(a, now, cleanupOn) : null;
  }
  if (-left < 7 * DAY) return { kind: 'trial_ended', key };
  return cleanupDue(a, now, cleanupOn);
}

function cleanupDue(a: Access, now: Date, cleanupOn: boolean): TrialMailDue | null {
  if (!cleanupOn || !a.keptUntil) return null;
  const until = a.keptUntil.getTime() - now.getTime();
  if (until > 0 && until <= TRIAL.warnDays * DAY) return { kind: 'readonly_cleanup_warning', key: a.keptUntil.toISOString() };
  return null;
}

/** Whether a read-only account's files are due to move to the Trash now (READONLY_CLEANUP on, kept long enough, warned). */
export const cleanupDueNow = (a: Access, now: Date, cleanupOn: boolean): boolean =>
  cleanupOn && a.state === 'read-only' && Boolean(a.keptUntil) && now.getTime() >= (a.keptUntil as Date).getTime();
