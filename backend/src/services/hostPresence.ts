import type { Server } from 'socket.io';
import Session from '../models/Session';
import SessionStateService from './SessionStateService';
import { stopProgramRecording } from './programRecording';
import { logger } from '../utils/logger';
import { env } from '../config/env';

/**
 * What happens when the host drops out mid-show (owner decision 2026-11-12):
 * everyone stays and keeps recording, guests are told the host is
 * reconnecting, and nobody is promoted (a guest must never get host
 * controls; producers can already run the show). If the host is not back in
 * HOST_GRACE_MS, the take is stopped (every participant finishes and uploads
 * their own tracks) and the session ends for everyone.
 *
 * A page refresh is back in a few seconds, so the room is only told after
 * ANNOUNCE_AFTER_MS, and a quick refresh shows nothing.
 */

export const HOST_GRACE_MS = env.HOST_GRACE_SECONDS * 1000;
const ANNOUNCE_AFTER_MS = 5000;

interface Absence { announce: NodeJS.Timeout; end: NodeJS.Timeout; announced: boolean }
const absences = new Map<string, Absence>();

const room = (sessionId: string) => `studio:${sessionId}`;

async function hostConnected(sessionId: string): Promise<boolean> {
  const active = await SessionStateService.getActiveParticipants(sessionId);
  return active.some((p) => p.role === 'host' && p.socketId);
}

/** The host's connection dropped. Safe to call more than once. */
export function hostAway(io: Server, sessionId: string): void {
  if (absences.has(sessionId)) return;
  const absence: Absence = {
    announced: false,
    announce: setTimeout(() => {
      absence.announced = true;
      io.to(room(sessionId)).emit('host-away', { sessionId, endsAt: Date.now() + HOST_GRACE_MS - ANNOUNCE_AFTER_MS });
    }, ANNOUNCE_AFTER_MS),
    end: setTimeout(() => { void hostGone(io, sessionId); }, HOST_GRACE_MS),
  };
  absences.set(sessionId, absence);
}

/** The host is back (joined the studio again). */
export function hostBack(io: Server, sessionId: string): void {
  const absence = absences.get(sessionId);
  if (!absence) return;
  clearTimeout(absence.announce);
  clearTimeout(absence.end);
  absences.delete(sessionId);
  if (absence.announced) io.to(room(sessionId)).emit('host-back', { sessionId });
}

/** Stops a running take for everyone: each participant finishes and uploads their own tracks. */
export async function stopTakeForEveryone(io: Server, sessionId: string): Promise<void> {
  const session = await Session.findById(sessionId);
  if (!session?.recordingActive) return;
  const recordingId = session.activeRecordingId || '';
  session.recordingActive = false;
  session.recordingEndTime = new Date();
  session.activeRecordingId = undefined;
  session.recordingQuality = undefined;
  await session.save();
  await stopProgramRecording(sessionId);
  io.to(room(sessionId)).emit('recording-stopped', { sessionId, recordingEndTime: session.recordingEndTime.getTime(), recordingId });
}

async function hostGone(io: Server, sessionId: string): Promise<void> {
  absences.delete(sessionId);
  try {
    if (await hostConnected(sessionId)) {
      io.to(room(sessionId)).emit('host-back', { sessionId });
      return;
    }
    await stopTakeForEveryone(io, sessionId);
    await SessionStateService.updateSessionStatus(sessionId, 'ended');
    io.to(room(sessionId)).emit('session-ended', { sessionId, reason: 'host-left' });
    logger.info('Session ended: the host did not come back', { sessionId });
  } catch (error) {
    logger.error('Ending a session after the host left failed', { sessionId, error: (error as Error).message });
  }
}
