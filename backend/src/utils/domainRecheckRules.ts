/**
 * Verified domains are checked again (security sweep 2026-12-17 follow-up):
 * custom domains and single sign-on domains were proved once and trusted
 * forever, so a domain that lapsed or changed hands kept serving pages or
 * requiring SSO for a workspace that no longer controls it. Each verified
 * domain's records are read again every RECHECK_EVERY_MS. Two limits:
 *   - misses: only an authoritative "no such record" counts (services/sso/dns.ts
 *     strict mode). MAX_FAILED_CHECKS misses in a row spanning MIN_FAILING_MS
 *     unverify (a DNS mistake fixed within three days never drops SSO
 *     enforcement); owners and admins are told when the misses start;
 *   - no proof at all: a resolver failure or timeout adds no miss, but it
 *     cannot keep a domain verified for ever (whoever holds a lapsed domain's
 *     DNS could answer SERVFAIL indefinitely). With no successful proof
 *     (`lastProvedAt`) for MAX_UNPROVED_MS the domain is unverified whatever
 *     the answers were; owners and admins are warned at WARN_UNPROVED_MS. A
 *     row never re-checked before (no `lastProvedAt`) starts its window at its
 *     first re-check.
 * Owners and admins are told when it is unverified. Every attempt is recorded
 * (`lastAttemptAt`) so a domain whose lookups keep erroring never holds the
 * others back.
 */

export const RECHECK_EVERY_MS = 6 * 60 * 60_000;
export const MAX_FAILED_CHECKS = 4;
export const MIN_FAILING_MS = 72 * 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
/** No successful proof for this long: unverified, whatever the lookups answered. */
export const MAX_UNPROVED_MS = 7 * DAY_MS;
/** No successful proof for this long: owners and admins are warned (once per window). */
export const WARN_UNPROVED_MS = 4 * DAY_MS;
/** Domains of each kind looked at per pass, least recently attempted first. */
export const RECHECK_BATCH = 200;
/** DNS lookups at once. */
export const RECHECK_CONCURRENCY = 8;

export type CheckResult = 'proved' | 'missing' | 'error';

export interface MissState { failedChecks?: number; firstFailedAt?: Date | null; lastProvedAt?: Date | null; lastAttemptAt?: Date | null }

export interface RecheckStep {
  failedChecks: number;
  firstFailedAt: Date | null;
  /** The last successful proof (or the start of a legacy row's window); written back on every attempt. */
  lastProvedAt: Date;
  unverify: boolean;
  /** Tell the owners: 'failing' at the first miss of a run, 'unproved' when the last proof turns WARN_UNPROVED_MS old. */
  warn: 'failing' | 'unproved' | null;
  /** False for a lookup error: the miss count and its start stay as they were. */
  counted: boolean;
}

const whole = (v: number | undefined): number => (Number.isFinite(v) && (v ?? 0) > 0 ? Math.floor(v ?? 0) : 0);

/** What one check does to a verified domain. */
export function recheckStep(state: MissState, result: CheckResult, now: Date, max = MAX_FAILED_CHECKS, minMs = MIN_FAILING_MS): RecheckStep {
  if (result === 'proved') return { failedChecks: 0, firstFailedAt: null, lastProvedAt: now, unverify: false, warn: null, counted: true };
  const proved = state.lastProvedAt ? new Date(state.lastProvedAt) : now;
  const unprovedMs = now.getTime() - proved.getTime();
  const before = state.lastAttemptAt ? new Date(state.lastAttemptAt).getTime() - proved.getTime() : 0;
  const stale = unprovedMs >= MAX_UNPROVED_MS;
  const staleWarn = !stale && unprovedMs >= WARN_UNPROVED_MS && before < WARN_UNPROVED_MS;
  const failed = whole(state.failedChecks);
  const since = failed > 0 && state.firstFailedAt ? new Date(state.firstFailedAt) : null;
  const gone: RecheckStep = { failedChecks: 0, firstFailedAt: null, lastProvedAt: proved, unverify: true, warn: null, counted: true };
  if (result === 'error') {
    if (stale) return gone;
    return { failedChecks: failed, firstFailedAt: since, lastProvedAt: proved, unverify: false, warn: staleWarn ? 'unproved' : null, counted: false };
  }
  const n = failed + 1;
  const start = since ?? now;
  if (stale || (n >= max && now.getTime() - start.getTime() >= minMs)) return gone;
  return { failedChecks: n, firstFailedAt: start, lastProvedAt: proved, unverify: false, warn: failed === 0 ? 'failing' : staleWarn ? 'unproved' : null, counted: true };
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
