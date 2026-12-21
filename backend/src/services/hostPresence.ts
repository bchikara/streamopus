import { endMeetingOf } from './meetingLive';
import type { Server, Socket } from 'socket.io';
import Session from '../models/Session';
import SessionStateService from './SessionStateService';
import { closeIdleSession } from './sessionIdle';
import { stopProgramRecording } from './programRecording';
import { endMeetingRecording } from './meetingRecording';
import { stopBackupCopies } from './backupCopy';
import { logger } from '../utils/logger';
import { env } from '../config/env';
import { endTakeOnSession } from './takeControl';
import { hostDropOutcome } from '../utils/producerControl';
import { broadcastStage } from './stageState';
import { endOnAir, overlayAtRest } from './showEnd';
import { announceRecording } from './recordingAnnounce';

/**
 * What happens when the host drops out mid-show (owner decisions 2026-11-12
 * and 2026-11-24): everyone stays and keeps recording, guests are told the
 * host is reconnecting, and nobody is promoted (a guest must never get host
 * controls).
 *
 * - With a signed-in producer in the room the show goes on: recording and the
 *   live stream keep running and producers keep full control, however long
 *   the host is gone. Once the host has been gone longer than HOST_GRACE_MS a
 *   producer may end the session for everyone (sessionHandlers end-session).
 * - With no producer, if the host is not back in HOST_GRACE_MS, the take is
 *   stopped (every participant finishes and uploads their own tracks) and the
 *   session ends for everyone. The last producer leaving while the host is
 *   away starts that same countdown from then.
 *
 * A page refresh is back in a few seconds, so the room is only told after
 * ANNOUNCE_AFTER_MS, and a quick refresh shows nothing.
 */

export const HOST_GRACE_MS = env.HOST_GRACE_SECONDS * 1000;
const ANNOUNCE_AFTER_MS = 5000;

interface Absence {
  since: number;
  announced: boolean;
  covered: boolean;
  announce: NodeJS.Timeout;
  /** The countdown to ending the session; null while a producer covers. */
  end: NodeJS.Timeout | null;
  endsAt: number | null;
}
const absences = new Map<string, Absence>();
/**
 * Sessions the host just ended, by when. The host's own leave-studio arrives
 * right after end-session; without this it started a host-away countdown on a
 * session that was already over (guests saw "The host is reconnecting" and the
 * grace timer ended it a second time).
 */
const ended = new Map<string, number>();
const ENDED_MEMORY_MS = 2 * 60 * 1000;

function justEnded(sessionId: string): boolean {
  const at = ended.get(sessionId);
  if (at === undefined) return false;
  if (Date.now() - at < ENDED_MEMORY_MS) return true;
  ended.delete(sessionId);
  return false;
}

const room = (sessionId: string) => `studio:${sessionId}`;

export async function hostConnected(sessionId: string): Promise<boolean> {
  const active = await SessionStateService.getActiveParticipants(sessionId);
  return active.some((p) => p.role === 'host' && p.socketId);
}

async function producerPresent(sessionId: string): Promise<boolean> {
  const active = await SessionStateService.getActiveParticipants(sessionId);
  return active.some((p) => p.role === 'producer' && p.socketId);
}

function awayPayload(sessionId: string, a: Absence) {
  return { sessionId, covered: a.covered, endsAt: a.covered ? null : a.endsAt, canEndAt: a.since + HOST_GRACE_MS };
}

function tellRoom(io: Server, sessionId: string, a: Absence): void {
  if (a.announced) io.to(room(sessionId)).emit('host-away', awayPayload(sessionId, a));
}

/** When the host has been away since (ms), or null while they are here. */
export function hostAwaySince(sessionId: string): number | null {
  return absences.get(sessionId)?.since ?? null;
}

/** The host's connection dropped (or they left). Safe to call more than once. */
export function hostAway(io: Server, sessionId: string): void {
  if (absences.has(sessionId) || justEnded(sessionId)) return;
  const absence: Absence = {
    since: Date.now(),
    announced: false,
    covered: false,
    end: null,
    endsAt: Date.now() + HOST_GRACE_MS,
    announce: setTimeout(() => {
      void producerPresent(sessionId).then((covered) => {
        absence.announced = true;
        absence.covered = covered;
        tellRoom(io, sessionId, absence);
      }).catch((error: Error) => logger.warn('Host-away notice failed', { sessionId, error: error.message }));
    }, ANNOUNCE_AFTER_MS),
  };
  absence.end = setTimeout(() => { void graceOver(io, sessionId); }, HOST_GRACE_MS);
  absences.set(sessionId, absence);
}

function forget(sessionId: string): Absence | undefined {
  const absence = absences.get(sessionId);
  if (!absence) return undefined;
  clearTimeout(absence.announce);
  if (absence.end) clearTimeout(absence.end);
  absences.delete(sessionId);
  return absence;
}

/** The host is back (joined the studio again). */
export function hostBack(io: Server, sessionId: string): void {
  ended.delete(sessionId);
  const absence = forget(sessionId);
  if (absence?.announced) io.to(room(sessionId)).emit('host-back', { sessionId });
}

/** The session is over for everyone: drop any absence bookkeeping. */
export function endAbsence(sessionId: string): void {
  forget(sessionId);
  ended.set(sessionId, Date.now());
}

/** A producer joined while the host is away: the show goes on, no countdown. */
export function producerJoined(io: Server, sessionId: string): void {
  const absence = absences.get(sessionId);
  if (!absence) return;
  if (absence.end) { clearTimeout(absence.end); absence.end = null; }
  absence.covered = true;
  tellRoom(io, sessionId, absence);
}

/** A producer left while the host is away: if nobody else covers, the usual countdown starts now. */
export async function producerLeft(io: Server, sessionId: string): Promise<void> {
  const absence = absences.get(sessionId);
  if (!absence || absence.end) return;
  if (await producerPresent(sessionId)) return;
  absence.covered = false;
  absence.endsAt = Date.now() + HOST_GRACE_MS;
  absence.end = setTimeout(() => { void graceOver(io, sessionId); }, HOST_GRACE_MS);
  tellRoom(io, sessionId, absence);
}

/** Someone joined mid-absence: tell them the host is reconnecting, as everyone else was told. */
export function tellJoiner(socket: Socket, sessionId: string): void {
  const absence = absences.get(sessionId);
  if (absence?.announced) socket.emit('host-away', awayPayload(sessionId, absence));
}

/** Stops a running take for everyone: each participant finishes and uploads their own tracks. */
export async function stopTakeForEveryone(io: Server, sessionId: string): Promise<void> {
  if (await announceTakeEnd(io, sessionId)) await finishTakeEnd(io, sessionId);
}

/**
 * The fast half of stopping a take: the take is ended on the session and every
 * browser is told to stop its recorder at once. True when a take was running.
 * The room hears it before the server-side recordings (egress) are stopped,
 * which can take seconds or hang when LiveKit Egress does not answer.
 */
export async function announceTakeEnd(io: Server, sessionId: string): Promise<boolean> {
  const session = await Session.findById(sessionId);
  if (!session?.recordingActive) return false;
  const recordingId = await endTakeOnSession(session);
  io.to(room(sessionId)).emit('recording-stopped', { sessionId, recordingEndTime: session.recordingEndTime?.getTime() ?? Date.now(), recordingId });
  return true;
}

/** The slow half: the program recording and backup copies stopped, and the chat says "Recording stopped". */
export async function finishTakeEnd(io: Server, sessionId: string): Promise<void> {
  await stopProgramRecording(sessionId);
  await stopBackupCopies(sessionId);
  // Nobody pressed Stop: the chat says "Recording stopped".
  await announceRecording(sessionId, { on: false }, io);
}

async function graceOver(io: Server, sessionId: string): Promise<void> {
  const absence = absences.get(sessionId);
  if (!absence) return;
  absence.end = null;
  try {
    const outcome = hostDropOutcome({ hostConnected: await hostConnected(sessionId), producerPresent: await producerPresent(sessionId) });
    if (outcome === 'host-back') { forget(sessionId); io.to(room(sessionId)).emit('host-back', { sessionId }); return; }
    if (outcome === 'producer-covers') {
      absence.covered = true;
      absence.announced = true;
      tellRoom(io, sessionId, absence);
      return;
    }
    forget(sessionId);
    await stopTakeForEveryone(io, sessionId);
    // A meeting records no take: its composite recording stops here (services/meetingRecording.ts).
    await endMeetingRecording(sessionId, io);
    await endMeetingOf(sessionId);
    const { setupId } = await endOnAir(io, sessionId);
    // Everyone still in the room is sent out either way; a visit before the booked start that never went on air stays booked.
    const closed = await closeIdleSession(sessionId);
    io.to(room(sessionId)).emit('session-ended', { sessionId, reason: 'host-left' });
    await broadcastStage(io, sessionId);
    await overlayAtRest(setupId);
    logger.info(closed === 'kept-booked' ? 'Studio closed, the booking kept: the host did not come back' : 'Session ended: the host did not come back', { sessionId });
  } catch (error) {
    logger.error('Ending a session after the host left failed', { sessionId, error: (error as Error).message });
  }
}
