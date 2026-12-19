import type { Server } from 'socket.io';
import { env } from '../../config/env';
import { planOf, type Plan } from '../../config/plans';
import { logger } from '../../utils/logger';
import {
  MEETING_FULL_GUEST, meetingAutomation, meetingFullForHost, meetingSeat,
  type MeetingAutomation, type SeatRole,
} from '../../utils/billing/meetingPlan';
import { getIOSafe } from '../socketService';
import { accessFor } from './entitlements';
import { meetingPayerOf, sessionPayerOf } from './payers';

/**
 * The plan side of a meeting (rules in utils/billing/meetingPlan.ts): how many
 * people it holds, and what may run by itself after it. The plan is the
 * payer's, worked out from the meeting (services/billing/payers.ts), never the
 * caller's. Enforced only with USAGE_ENFORCE.
 *
 * The size is checked wherever someone new comes in: the join link
 * (controllers/sessionEntryController.ts, before a guest identity is made),
 * admitting from the waiting room (services/meetingLobby.ts), the studio
 * socket (socket/handlers/participantHandlers.ts join-studio) and the LiveKit
 * token (controllers/livekitController.ts). "In the meeting" is the server's
 * own present count (the studio sockets), the same the green room reads.
 * Two people arriving at the very same moment at cap - 1 may both get in.
 */

export interface MeetingCap { cap: number | null; plan: Plan | null }

/** The meeting's cap: null when not enforced; 0 (nobody new) when it has no payer. */
export async function meetingCapOf(sessionId: string): Promise<MeetingCap> {
  if (!env.USAGE_ENFORCE) return { cap: null, plan: null };
  const payer = await sessionPayerOf(sessionId);
  if (!payer) return { cap: 0, plan: null };
  const plan = planOf((await accessFor(payer)).planId);
  return { cap: plan.meetingMaxParticipants, plan };
}

/** The people in the studio now (one per account). */
export async function presentIn(sessionId: string, io: Server | null = getIOSafe()): Promise<Set<string>> {
  if (!io) return new Set();
  const sockets = await io.in(`studio:${sessionId}`).fetchSockets();
  return new Set(sockets.map((s) => String((s.data as { userId?: string }).userId ?? '')).filter(Boolean));
}

export interface MeetingFull { status: 403; code: 'meeting-full'; message: string }

/** Tells the host and co-hosts, as one line in their meeting room, why someone was turned away. */
export function tellCrewFull(sessionId: string, plan: Plan | null, io: Server | null = getIOSafe()): void {
  io?.to(`studio:${sessionId}:control`).emit('meeting-full', { sessionId, message: meetingFullForHost(plan) });
}

/**
 * Null when this person may come into the meeting now; else the refusal for
 * them (the calm guest line) after the crew is told why. Shows, the host and
 * co-hosts are never refused.
 */
export async function refuseMeetingSeat(
  session: { _id: unknown; kind?: unknown }, userId: string | undefined, role: SeatRole, io: Server | null = getIOSafe(),
): Promise<MeetingFull | null> {
  if (session.kind !== 'meeting' || role === 'host' || role === 'producer' || !env.USAGE_ENFORCE) return null;
  const sessionId = String(session._id);
  const { cap, plan } = await meetingCapOf(sessionId);
  const present = await presentIn(sessionId, io);
  if (userId) present.delete(userId);
  if (meetingSeat({ kind: session.kind, role, othersPresent: present.size, cap }) === 'enter') return null;
  logger.info('Meeting full: someone new turned away', { sessionId, cap, present: present.size, plan: plan?.id ?? null });
  tellCrewFull(sessionId, plan, io);
  return { status: 403, code: 'meeting-full', message: MEETING_FULL_GUEST };
}

/**
 * What may run by itself when a meeting ends (connector autopilot, the AI
 * part of meeting memory), from the meeting's payer. Background work asks at
 * its start; 'none' and 'manual-only' skip quietly (info log, no retry).
 */
export async function meetingAutomationOf(m: { workspaceId?: unknown; sessionId?: unknown } | null): Promise<MeetingAutomation> {
  if (!env.USAGE_ENFORCE) return 'full';
  const payer = await meetingPayerOf(m);
  if (!payer) return meetingAutomation({ enforced: true, hasPayer: false, state: null, plan: null });
  const access = await accessFor(payer);
  return meetingAutomation({ enforced: true, hasPayer: true, state: access.state, plan: planOf(access.planId) });
}
