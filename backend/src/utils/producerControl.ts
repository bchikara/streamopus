/**
 * The producer's rules (owner decisions 2026-11-24; Descript Rooms' Control
 * Room is the reference: producers are never seen or recorded, heard only
 * through push-to-talk, and listed as "Not recorded" for everyone).
 *
 * Pure so the rules are checkable without a database (__checks__/producer-control.check.ts).
 */

/** Who a producer's push-to-talk reaches: the host, everyone in the studio, or one person (a user id). */
export type TalkbackTarget = 'host' | 'all' | string;

/** Accepts 'host', 'all', or someone else who is in the room right now. Anything else is refused (null). */
export function normalizeTalkbackTarget(raw: unknown, self: string, present: ReadonlySet<string>): TalkbackTarget | null {
  if (raw === 'host' || raw === 'all') return raw;
  if (typeof raw !== 'string' || !/^[0-9a-f]{24}$/.test(raw) || raw === self) return null;
  return present.has(raw) ? raw : null;
}

/**
 * The host's connection is gone past the grace period. With a signed-in
 * producer in the room the show goes on (recording and the stream keep
 * running, producers keep control); without one the session ends.
 */
export type HostDropOutcome = 'host-back' | 'producer-covers' | 'end';

export function hostDropOutcome(s: { hostConnected: boolean; producerPresent: boolean }): HostDropOutcome {
  if (s.hostConnected) return 'host-back';
  return s.producerPresent ? 'producer-covers' : 'end';
}

/** A producer may end the session for everyone only once the host has been gone longer than the grace period. */
export function producerMayEndSession(s: { hostAwaySince: number | null; now: number; graceMs: number }): boolean {
  return s.hostAwaySince !== null && s.now - s.hostAwaySince >= s.graceMs;
}

export type GoLiveVerdict = { ok: true } | { ok: false; status: 403 | 409; message: string };

export const HOST_ABSENT_FOR_LIVE = 'The host needs to be in the studio to go live. You can stop a running stream at any time.';

/**
 * Starting a stream: the host always; a producer only with the host in the
 * studio and only with one of the host's saved setups (the host's
 * destinations and keys, which never reach the producer's browser).
 */
export function mayStartStream(s: { role: 'host' | 'producer' | 'guest' | null; hostPresent: boolean; usesHostSetup: boolean }): GoLiveVerdict {
  if (s.role === 'host') return { ok: true };
  if (s.role !== 'producer') return { ok: false, status: 403, message: 'Only the host or a producer can start a stream' };
  if (!s.usesHostSetup) return { ok: false, status: 403, message: 'Producers go live with one of the host’s saved setups.' };
  if (!s.hostPresent) return { ok: false, status: 409, message: HOST_ABSENT_FOR_LIVE };
  return { ok: true };
}

/** Reading the host's setups for the Go-live panel follows the same presence rule. */
export function mayReadHostSetups(s: { role: 'host' | 'producer' | 'guest' | null; hostPresent: boolean }): GoLiveVerdict {
  if (s.role === 'host') return { ok: true };
  if (s.role !== 'producer') return { ok: false, status: 403, message: 'Only the host or a producer can see the host’s setups' };
  return s.hostPresent ? { ok: true } : { ok: false, status: 409, message: HOST_ABSENT_FOR_LIVE };
}
