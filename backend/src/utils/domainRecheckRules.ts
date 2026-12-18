/**
 * Verified domains are checked again (security sweep 2026-12-17 follow-up):
 * custom domains and single sign-on domains were proved once and trusted
 * forever, so a domain that lapsed or changed hands kept serving pages or
 * requiring SSO for a workspace that no longer controls it. Each verified
 * domain's records are read again every RECHECK_EVERY_MS. Only an
 * authoritative "no such record" counts as a miss (services/sso/dns.ts strict
 * mode); a resolver failure or timeout proves nothing and is not counted.
 * A domain goes back to unverified only after MAX_FAILED_CHECKS misses in a
 * row spanning at least MIN_FAILING_MS (so a DNS mistake fixed within three
 * days never drops SSO enforcement); its owners and admins are told when the
 * misses start and when it is unverified. Every attempt is recorded
 * (`lastAttemptAt`) so a domain whose lookups keep erroring never holds the
 * others back.
 */

export const RECHECK_EVERY_MS = 6 * 60 * 60_000;
export const MAX_FAILED_CHECKS = 4;
export const MIN_FAILING_MS = 72 * 60 * 60_000;
/** Domains of each kind looked at per pass, least recently attempted first. */
export const RECHECK_BATCH = 200;
/** DNS lookups at once. */
export const RECHECK_CONCURRENCY = 8;

export type CheckResult = 'proved' | 'missing' | 'error';

export interface MissState { failedChecks?: number; firstFailedAt?: Date | null }

export interface RecheckStep {
  failedChecks: number;
  firstFailedAt: Date | null;
  unverify: boolean;
  /** The first miss of a run: tell the owners it is failing (once per run). */
  warn: boolean;
  /** False for a lookup error: the miss count and its start stay as they were. */
  counted: boolean;
}

/** What one check does to a verified domain. */
export function recheckStep(state: MissState, result: CheckResult, now: Date, max = MAX_FAILED_CHECKS, minMs = MIN_FAILING_MS): RecheckStep {
  const failed = Number.isFinite(state.failedChecks) && (state.failedChecks ?? 0) > 0 ? Math.floor(state.failedChecks ?? 0) : 0;
  const since = failed > 0 && state.firstFailedAt ? new Date(state.firstFailedAt) : null;
  if (result === 'error') return { failedChecks: failed, firstFailedAt: since, unverify: false, warn: false, counted: false };
  if (result === 'proved') return { failedChecks: 0, firstFailedAt: null, unverify: false, warn: false, counted: true };
  const n = failed + 1;
  const start = since ?? now;
  const unverify = n >= max && now.getTime() - start.getTime() >= minMs;
  return unverify
    ? { failedChecks: 0, firstFailedAt: null, unverify: true, warn: false, counted: true }
    : { failedChecks: n, firstFailedAt: start, unverify: false, warn: failed === 0, counted: true };
}

const NOTHING = new Set(['ENOTFOUND', 'ENODATA', 'ENOTIMP', 'ESERVFAIL', 'NXDOMAIN']);
/** Authoritative "no such name" / "no such record" only. */
const NO_RECORDS = new Set(['ENOTFOUND', 'ENODATA', 'NXDOMAIN']);

/**
 * Whether a DNS lookup error code means "no records" (an empty answer) or
 * must be thrown (services/sso/dns.ts). Strict, for the periodic re-check:
 * only NXDOMAIN / NODATA. Lenient (a person pressing Verify): resolver
 * failures read as "not found yet" too, as before.
 */
export function noRecordsCode(code: string | undefined, strict: boolean): boolean {
  return (strict ? NO_RECORDS : NOTHING).has(code ?? '');
}

/** Due for a check: never attempted, or the last attempt is RECHECK_EVERY_MS old. */
export function recheckDueBefore(now: number): Date {
  return new Date(now - RECHECK_EVERY_MS);
}
