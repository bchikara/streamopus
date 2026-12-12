import { Server, Socket } from 'socket.io';
import { logger } from '../../utils/logger';
import { track } from '../../services/analytics/track';
import Session, { ISession } from '../../models/Session';
import { broadcastStage, endTalksOf, presentUserIds, readStageState } from '../../services/stageState';
import { attachTake, recordHostConsent } from '../../services/recordingConsent';
import { blockingTake, waitingMessage } from '../../utils/recordingConsent';
import { startProgramRecording, stopProgramRecording } from '../../services/programRecording';
import { musicFactsForSession } from '../../services/musicFilter';
import { rememberAudioOnlyTake } from '../../services/recordingMode';
import { startBackupCopies, stopBackupCopies } from '../../services/backupCopy';
import { endTakeOnSession, resetTakeControl, takeControlPayload } from '../../services/takeControl';
import { controlsRecording, roleIn } from './access';
import { policyForSession } from '../../services/recordingPolicy';
import { HOST_ONLY_MESSAGE } from '../../utils/recordingPolicy';
import { mayRecord, readRehearsal } from '../../utils/rehearsal';
import { rememberRehearsalTake } from '../../services/attendeeState';
import { breakoutsOpen } from '../../services/breakouts';
import { takeStartAt } from '../../utils/takePauses';
import { stampTakeStart, takeIdUsedInShow } from '../../services/takeSelection';

/**
 * "A take is running": sent to anyone (re)joining mid-take. Carries the take's
 * start and the server's clock now, so the joiner can place their recording on
 * the take's timeline (frontend lib/recording/takeOrigin.ts).
 */
export function recordingSyncPayload(session: ISession, sessionId: string) {
  return {
    sessionId,
    recordingInProgress: session.recordingActive || false,
    recordingStartTime: session.recordingStartTime?.getTime() || null,
    sessionStartTime: session.startedAt?.getTime() || Date.now(),
    recordingId: session.recordingActive ? session.activeRecordingId : null,
    participantJoinTime: Date.now(),
    recommendedQuality: session.recordingQuality || { videoQuality: '1080p', audioQuality: 'high' },
    // The session's mode cannot change during a take, so this is the running take's mode too.
    audioOnly: Boolean(session.audioOnly),
    // Paused, earlier pauses and a running countdown, so a joiner shows "Paused" or the right number (services/takeControl.ts).
    ...takeControlPayload(session),
  };
}

/** recording-state-sync with the policy's word on guests' local copies (utils/recordingPolicy.ts). */
export async function recordingSyncWithPolicy(session: ISession, sessionId: string) {
  return { ...recordingSyncPayload(session, sessionId), guestLocal: (await policyForSession(sessionId)).guestLocal };
}

/**
 * Everyone on stage must have agreed to be recorded (utils/recordingConsent.ts).
 * Answers who on stage still has to agree (empty when the take may start) and
 * who is on stage. The host's own record is made by the caller once the take
 * may start: starting a take in their session is their agreement.
 */
export async function consentGate(session: ISession, sessionId: string): Promise<{ ids: string[]; names: string[]; stage: string[] }> {
  const state = await readStageState(sessionId);
  const stage = state?.stage ?? [];
  const ids = blockingTake(stage, state?.needConsent ?? []);
  const crew = new Map((session.crew ?? []).map((c) => [String(c.userId), c.name]));
  return { ids, names: ids.map((id) => crew.get(id) ?? 'a guest'), stage };
}

export function registerRecordingHandlers(io: Server, socket: Socket): void {
  socket.on('start-recording', async (data: {
    sessionId: string;
    recordingId: string;
    recommendedQuality: { videoQuality: string; audioQuality: string };
    /** How long the sender's own recorder had been running when it sent this (a host starts locally first). */
    recordedForMs?: number;
  }) => {
    const { sessionId, recordingId, recommendedQuality } = data;
    // Read before any await: the take's start must not move with how long the checks below take.
    const startedAt = takeStartAt(Date.now(), data.recordedForMs);
    try {
      const may = await controlsRecording(socket, sessionId);
      if (may === 'refused') return void socket.emit('recording-blocked', { sessionId, recordingId, waitingFor: [], message: HOST_ONLY_MESSAGE });
      if (may !== 'yes') return;

      const session = await Session.findById(sessionId);
      // A meeting is never recorded: transcript only.
      if (!session || session.kind === 'meeting') return;

      if (session.recordingActive) {
        socket.emit('recording-already-active', { sessionId, recordingStartTime: session.recordingStartTime?.getTime() });
        return;
      }

      // A rehearsal is not recorded unless the host chose to keep it (utils/rehearsal.ts).
      const rehearsal = mayRecord(readRehearsal(session.rehearsal));
      if (!rehearsal.ok) return void socket.emit('recording-blocked', { sessionId, recordingId, waitingFor: [], message: rehearsal.message });
      // Nothing in a breakout is recorded: no take while rooms are open (services/breakouts.ts).
      if (await breakoutsOpen(sessionId)) {
        socket.emit('recording-blocked', { sessionId, recordingId, waitingFor: [], message: 'Breakout rooms are open. Bring everyone back before recording.' });
        return;
      }
      const gate = await consentGate(session, sessionId);
      if (gate.ids.length) {
        // Calm, not an error: the take starts once they agree (their screen shows the line).
        socket.emit('recording-blocked', { sessionId, recordingId, waitingFor: gate.ids, message: waitingMessage(gate.names) });
        // Everyone's stage state catches up, so the guest sees the line and the next Record press is checked locally.
        await broadcastStage(io, sessionId);
        return;
      }
      await recordHostConsent(session);
      // A take id is used once in the whole show (security review rounds 6 and 7): an old one would bring back a
      // take's selection, or tie this take to another session's Recording.
      if ((session.recordingTakes ?? []).some((t) => t.takeId === recordingId) || await takeIdUsedInShow(session.projectId, recordingId)) {
        socket.emit('recording-blocked', { sessionId, recordingId, waitingFor: [], message: 'That take could not start. Press Record again.' });
        return;
      }

      session.recordingActive = true;
      session.recordingStartTime = new Date(startedAt);
      resetTakeControl(session);
      session.activeRecordingId = recordingId;
      session.recordingQuality = recommendedQuality;
      // Keep music out (utils/musicFilter.ts): fixed for this take, read by the program recording and copied to the Recording.
      session.recordingMusic = { takeId: recordingId, ...(await musicFactsForSession(session)) };
      await session.save();
      // What the host left out of people's own tracks (utils/recordSelection.ts): stamped atomically from the selection
      // as it is now; changes during the take are added by record:select, and assembly keeps only what it allows.
      await stampTakeStart(sessionId, recordingId);
      // The mode comes from the session, never from the caller: every client records what the server says.
      const audioOnly = Boolean(session.audioOnly);
      if (audioOnly) await rememberAudioOnlyTake(sessionId, recordingId);
      if (rehearsal.value.rehearsalTake) await rememberRehearsalTake(sessionId, recordingId);
      await attachTake(sessionId, gate.stage, recordingId);

      // The host's mic is now on tape: a private talk they were in has to end. Broadcasting also
      // pins the on-air scene now (off-air editing), before any edit can slip into the take.
      await endTalksOf(sessionId, String(session.userId));
      await broadcastStage(io, sessionId);

      io.to(`studio:${sessionId}`).emit('recording-started', {
        sessionId,
        recordingStartTime: session.recordingStartTime.getTime(),
        sessionStartTime: session.startedAt?.getTime() || session.recordingStartTime.getTime(),
        recommendedQuality,
        recordingId,
        audioOnly,
        // The server's clock now, so every device places the take's start on its own clock.
        serverNow: Date.now(),
        // Off: guests' and producers' browsers keep no local copy (the upload is refused anyway).
        guestLocal: (await policyForSession(sessionId)).guestLocal,
      });
      track(session.userId, 'recording_started', { audio_only: audioOnly, rehearsal: Boolean(rehearsal.value.rehearsalTake) }, { dedupeKey: recordingId });

      // The finished show, when the host asked for it. Its outcome goes to the whole room so every
      // host and producer screen agrees; a failure never stops the per-person recording.
      const program = await startProgramRecording(sessionId, recordingId);
      if (program.state !== 'off') io.to(`studio:${sessionId}`).emit('program-recording', { sessionId, recordingId, ...program });
      // The server's backup copy of each person on stage (services/backupCopy/); never stops the take.
      await startBackupCopies(sessionId, recordingId, await presentUserIds(io, sessionId));
    } catch (error) {
      logger.error('Error starting recording', { sessionId, error: (error as Error).message });
    }
  });

  socket.on('stop-recording', async (data: { sessionId: string; recordingId: string }) => {
    const { sessionId, recordingId } = data;
    try {
      const may = await controlsRecording(socket, sessionId);
      // No recordingId: nothing this tab started needs winding down, the take runs on.
      if (may === 'refused') return void socket.emit('recording-blocked', { sessionId, waitingFor: [], message: HOST_ONLY_MESSAGE });
      if (may !== 'yes') return;

      const session = await Session.findById(sessionId);
      if (!session) return;

      // An open pause closes here: ending while paused keeps everything before the pause.
      await endTakeOnSession(session);

      // The room stops first: every recorder ends now, in line with the host's. Stopping the
      // server-side copies waits on LiveKit egress (seconds when it is slow or has failed), and
      // waiting for it here kept everyone else recording that much longer.
      io.to(`studio:${sessionId}`).emit('recording-stopped', {
        sessionId,
        recordingEndTime: session.recordingEndTime?.getTime() ?? Date.now(),
        recordingId,
      });
      await stopProgramRecording(sessionId);
      await stopBackupCopies(sessionId);
    } catch (error) {
      logger.error('Error stopping recording', { sessionId, error: (error as Error).message });
    }
  });

  socket.on('query-recording-state', async (data: { sessionId: string }) => {
    const { sessionId } = data;
    try {
      if (!(await roleIn(socket, sessionId))) return;
      const session = await Session.findById(sessionId);
      if (!session) return;
      socket.emit('recording-state-sync', await recordingSyncWithPolicy(session, sessionId));
    } catch (error) {
      logger.error('Error querying recording state', { sessionId, error: (error as Error).message });
    }
  });
}
