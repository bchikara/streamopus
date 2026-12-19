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
 * token (controllers/livekitController.ts). "In the meeting" is everyone with
 * a studio socket OR connected to the meeting's main LiveKit room, one per
 * account (security review 2026-12-19: a token used straight against LiveKit,
 * with no studio socket, must still count). When enforcing and LiveKit cannot
 * be read, nobody new gets in (fail closed); the host and co-hosts still do.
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

/** The account ids connected to a LiveKit room; throws when LiveKit cannot be read. */
export type RoomPeople = (room: string) => Promise<string[]>;

const LIVEKIT_READ_MS = 5_000;
/** A person's identity is their account id; phones used as cameras (`phone:`), egress and other agents are not people. */
const PERSON = /^[0-9a-f]{24}$/i;

async function livekitPeople(room: string): Promise<string[]> {
  const { RoomServiceClient } = await import('livekit-server-sdk');
  const rooms = new RoomServiceClient(env.LIVEKIT_WS_URL.replace(/^ws(s?):\/\//, 'http$1://'), env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET);
  const read = async () => {
    // listRooms by name answers [] for a room not made yet, where listParticipants would throw "not found".
    const [open] = await rooms.listRooms([room]);
    if (!open || !open.numParticipants) return [];
    return (await rooms.listParticipants(room)).map((p) => p.identity);
  };
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('LiveKit did not answer in time')), LIVEKIT_READ_MS); });
  try { return await Promise.race([read(), late]); } finally { clearTimeout(timer); }
}

let roomPeople: RoomPeople = livekitPeople;
/** For checks: a stand-in LiveKit; null puts the real one back. */
export function useRoomPeopleForChecks(f: RoomPeople | null): void { roomPeople = f ?? livekitPeople; }

/**
 * The people in the meeting now, one per account: the studio sockets united
 * with the main LiveKit room. Null when LiveKit could not be read.
 */
export async function presentIn(sessionId: string, io: Server | null = getIOSafe()): Promise<Set<string> | null> {
  const sockets = io ? await io.in(`studio:${sessionId}`).fetchSockets() : [];
  let live: string[];
  try {
    live = await roomPeople(sessionId);
  } catch (error) {
    logger.warn('Meeting size: LiveKit could not be read', { sessionId, error: (error as Error).message });
    return null;
  }
  const ids = [...sockets.map((s) => String((s.data as { userId?: string }).userId ?? '')), ...live];
  return new Set(ids.filter((id) => PERSON.test(id)));
}

export interface MeetingFull { status: 403 | 503; code: 'meeting-full' | 'meeting-unavailable'; message: string }

const UNAVAILABLE: MeetingFull = { status: 503, code: 'meeting-unavailable', message: 'Cue could not let you in just now. Try again in a moment.' };

/** Tells the host and co-hosts that admitting waits: the meeting's size could not be read. */
export function tellCrewUnchecked(sessionId: string, io: Server | null = getIOSafe()): void {
  io?.to(`studio:${sessionId}:control`).emit('meeting-full', { sessionId, message: 'Cue could not check how many people are in the meeting, so nobody new was let in. Try again in a moment.' });
}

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
  if (cap === 0) {
    logger.info('Meeting full: no payer, someone new turned away', { sessionId });
    tellCrewFull(sessionId, plan, io);
    return { status: 403, code: 'meeting-full', message: MEETING_FULL_GUEST };
  }
  const present = await presentIn(sessionId, io);
  // Fail closed: without LiveKit's count nobody new comes in.
  if (!present) return UNAVAILABLE;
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
