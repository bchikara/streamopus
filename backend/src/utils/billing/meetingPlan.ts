import type { Plan } from '../../config/plans';
import type { AccessState } from './entitlement';

/**
 * A meeting's plan rules (docs/PRICING.md "Meetings"), pure so
 * __checks__/meeting-plan.check.ts runs them alone. The plan is always the
 * meeting's payer's (the show's workspace owner, else its host), never a
 * guest's: guests stay free.
 *
 * 1. Size: at most `Plan.meetingMaxParticipants` people at once, host
 *    included. The host and co-hosts always get in (they run it); someone
 *    already in (a second tab, a reconnect) is never counted against
 *    themselves. No payer = nobody new gets in (fail closed).
 * 2. Automatic work after a meeting (connector autopilot, the AI part of
 *    meeting memory): 'full' on a plan with autopilot, 'manual-only' on one
 *    without (manual one-click actions stay), 'none' for a read-only payer or
 *    no payer at all. Both only when USAGE_ENFORCE is on.
 */

export type SeatRole = 'host' | 'producer' | 'guest' | null;

export interface SeatInput {
  kind: unknown;
  role: SeatRole;
  /** People in the meeting now, the asker left out. */
  othersPresent: number;
  /** The payer's cap; null when not enforced (USAGE_ENFORCE off); 0 when the meeting has no payer. */
  cap: number | null;
}

export function meetingSeat(i: SeatInput): 'enter' | 'full' {
  if (i.kind !== 'meeting' || i.cap === null) return 'enter';
  if (i.role === 'host' || i.role === 'producer') return 'enter';
  return i.othersPresent < i.cap ? 'enter' : 'full';
}

/** How many of `waiting` the host may admit now: what is left under the cap, never below 0. */
export function admitRoom(present: number, cap: number | null, waiting: number): number {
  if (cap === null) return waiting;
  return Math.max(0, Math.min(waiting, cap - present));
}

/** The guest's one line. Says nothing about plans: that is the host's business. */
export const MEETING_FULL_GUEST = 'This meeting is full.';

/** The host's line: why, and what would let more people in. */
export function meetingFullForHost(plan: Pick<Plan, 'name' | 'meetingMaxParticipants' | 'id'> | null): string {
  if (!plan) return 'Someone could not join: this meeting is full. Choose a plan to let more people in.';
  const who = plan.id === 'trial' ? 'meetings on the trial' : `${plan.name} meetings`;
  return `Someone could not join: ${who} hold up to ${plan.meetingMaxParticipants} people. Choose a plan with bigger meetings to let more in.`;
}

export type MeetingAutomation = 'full' | 'manual-only' | 'none';

export function meetingAutomation(i: { enforced: boolean; hasPayer: boolean; state: AccessState | null; plan: Pick<Plan, 'autopilot'> | null }): MeetingAutomation {
  if (!i.enforced) return 'full';
  if (!i.hasPayer || !i.plan || i.state === null || i.state === 'read-only') return 'none';
  return i.plan.autopilot ? 'full' : 'manual-only';
}
