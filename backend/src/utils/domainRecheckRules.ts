/**
 * Verified domains are checked again (security sweep 2026-12-17 follow-up):
 * custom domains and single sign-on domains were proved once and trusted
 * forever, so a domain that lapsed or changed hands kept serving pages or
 * requiring SSO for a workspace that no longer controls it. Each verified
 * domain's records are read again every RECHECK_EVERY_MS; after
 * MAX_FAILED_CHECKS answers in a row that do not prove it (about a day, so a
 * short DNS mistake is forgiven) it goes back to unverified and every use
 * stops (every reader asks for `verifiedAt`). A lookup that errors (timeout)
 * proves nothing either way and is not counted.
 */

export const RECHECK_EVERY_MS = 6 * 60 * 60_000;
export const MAX_FAILED_CHECKS = 4;
/** Domains of each kind looked at per pass, oldest check first. */
export const RECHECK_BATCH = 200;

export type CheckResult = 'proved' | 'missing' | 'error';

export interface RecheckStep { failedChecks: number; unverify: boolean; touched: boolean }

/** What one check does to a verified domain that had `failed` misses in a row before it. */
export function recheckStep(failed: number, result: CheckResult, max = MAX_FAILED_CHECKS): RecheckStep {
  const before = Number.isFinite(failed) && failed > 0 ? Math.floor(failed) : 0;
  if (result === 'error') return { failedChecks: before, unverify: false, touched: false };
  if (result === 'proved') return { failedChecks: 0, unverify: false, touched: true };
  const n = before + 1;
  return n >= max ? { failedChecks: 0, unverify: true, touched: true } : { failedChecks: n, unverify: false, touched: true };
}

/** Due for a check: never checked, or the last one is RECHECK_EVERY_MS old. */
export function recheckDueBefore(now: number): Date {
  return new Date(now - RECHECK_EVERY_MS);
}
