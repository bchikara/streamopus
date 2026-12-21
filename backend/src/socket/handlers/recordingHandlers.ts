import { endLiveTake } from '../../services/liveTranscript/live';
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
import { newTakeId, stampTakeStart } from '../../services/takeSelection';
import { unsignedOnStage } from '../../services/guestBooking/takeWarning';
import { announceRecording } from '../../services/recordingAnnounce';
import { socketUserId } from './access';
import { blockedPayload, refuseForSession } from '../../services/billing/sessionGate';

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

/** What the start-recording acknowledgement answers: the server's take id when the take started. */
interface StartAck { ok: boolean; recordingId?: string; recordingStartTime?: number; serverNow?: number; message?: string }
type Answer = (r: StartAck) => void;
const answerer = (ack: unknown): Answer => (r) => { if (typeof ack === 'function') (ack as (x: StartAck) => void)(r); };
type Quality = { videoQuality: string; audioQuality: string };
interface StartData { sessionId: string; recommendedQuality: Quality }
const COULD_NOT_START = 'The take could not start. Try again.';
/** How far the take's real start may sit after the one first shown before the show clock is sent again. */
const CLOCK_RESEND_MS = 250;

/** Says no to a start: the acknowledgement and, with a message, the calm line on the caller's screen. */
function refuse(socket: Socket, answer: Answer, sessionId: string, message?: string, waitingFor: string[] = []): void {
  answer({ ok: false, ...(message ? { message } : {}) });
  if (message) socket.emit('recording-blocked', { sessionId, waitingFor, message });
}

/**
 * Every rule a take's start must pass, in order. Returns the session and the people on stage when it may start;
 * otherwise it has already answered the caller.
 */
async function sessionThatMayRecord(io: Server, socket: Socket, sessionId: string, answer: Answer): Promise<{ session: ISession; stage: string[] } | null> {
  const may = await controlsRecording(socket, sessionId);
  if (may === 'refused') return void refuse(socket, answer, sessionId, HOST_ONLY_MESSAGE), null;
  if (may !== 'yes') return void answer({ ok: false }), null;
  const session = await Session.findById(sessionId);
  // A meeting is never recorded: transcript only.
  if (!session || session.kind === 'meeting') return void answer({ ok: false }), null;
  // The show's payer, never the person pressing Record: a read-only account (trial ended) records nothing new.
  const locked = session.recordingActive ? null : await refuseForSession(session, 'record');
  if (locked) {
    answer({ ok: false, message: locked.message });
    socket.emit('recording-blocked', blockedPayload(sessionId, locked));
    return null;
  }
  if (session.recordingActive) {
    // Already running: the caller gets the running take's id, so its recorder joins that take.
    answer({ ok: true, recordingId: session.activeRecordingId, recordingStartTime: session.recordingStartTime?.getTime(), serverNow: Date.now() });
    socket.emit('recording-already-active', { sessionId, recordingStartTime: session.recordingStartTime?.getTime() });
    return null;
  }
  // A rehearsal is not recorded unless the host chose to keep it (utils/rehearsal.ts).
  const rehearsal = mayRecord(readRehearsal(session.rehearsal));
  if (!rehearsal.ok) return void refuse(socket, answer, sessionId, rehearsal.message), null;
  // Nothing in a breakout is recorded: no take while rooms are open (services/breakouts.ts).
  if (await breakoutsOpen(sessionId)) return void refuse(socket, answer, sessionId, 'Breakout rooms are open. Bring everyone back before recording.'), null;
  const gate = await consentGate(session, sessionId);
  if (gate.ids.length) {
    // Calm, not an error: the take starts once they agree (their screen shows the line).
    refuse(socket, answer, sessionId, waitingMessage(gate.names), gate.ids);
    // Everyone's stage state catches up, so the guest sees the line and the next Record press is checked locally.
    await broadcastStage(io, sessionId);
    return null;
  }
  await recordHostConsent(session);
  return { session, stage: gate.stage };
}

/**
 * Marks the session recording this take and binds it (security review round 8): the take id is the server's, the
 * selection is stamped and the take's Recording made bound to this session (services/takeSelection.ts
 * stampTakeStart) before anyone is told the take started. False when it could not be bound; nothing records then.
 */
async function openTake(session: ISession, sessionId: string, takeId: string, quality: Quality, startedAt: number): Promise<boolean> {
  session.recordingActive = true;
  session.recordingStartTime = new Date(startedAt);
  resetTakeControl(session);
  session.activeRecordingId = takeId;
  session.recordingQuality = quality;
  // Keep music out (utils/musicFilter.ts): fixed for this take, read by the program recording and copied to the Recording.
  const music = await musicFactsForSession(session);
  session.recordingMusic = { takeId, ...music };
  await session.save();
  const bound = await stampTakeStart({ sessionId, projectId: session.projectId, takeId, startedAt: new Date(startedAt), music });
  if (bound) return true;
  await Session.updateOne({ _id: sessionId, activeRecordingId: takeId }, { $set: { recordingActive: false } });
  return false;
}

/** The start-recording event: the server makes the take; every recorder (the host's too) starts from its broadcast. */
async function startTake(io: Server, socket: Socket, data: StartData, answer: Answer): Promise<void> {
  const { sessionId, recommendedQuality } = data;
  const ready = await sessionThatMayRecord(io, socket, sessionId, answer);
  if (!ready) return;
  const { session } = ready;
  const recordingId = newTakeId();
  const opened = Date.now();
  if (!(await openTake(session, sessionId, recordingId, recommendedQuality, opened))) return refuse(socket, answer, sessionId, COULD_NOT_START);
  // The mode comes from the session, never from the caller: every client records what the server says.
  const audioOnly = Boolean(session.audioOnly);
  if (audioOnly) await rememberAudioOnlyTake(sessionId, recordingId);
  const verdict = mayRecord(readRehearsal(session.rehearsal));
  const rehearsalTake = verdict.ok && verdict.value.rehearsalTake;
  if (rehearsalTake) await rememberRehearsalTake(sessionId, recordingId);
  await attachTake(sessionId, ready.stage, recordingId);
  // The host's mic is now on tape: a private talk they were in has to end. Broadcasting also
  // pins the on-air scene now (off-air editing), before any edit can slip into the take.
  await endTalksOf(sessionId, String(session.userId));
  await broadcastStage(io, sessionId);
  // Every recorder, the host's too, starts on this answer: the take starts now, not when the request arrived.
  // Off: guests' and producers' browsers keep no local copy (the upload is refused anyway). Read before the take is
  // dated, so the broadcast's serverNow is its sending time (a guest's clock correction reads it).
  const { guestLocal } = await policyForSession(sessionId);
  const recordingStartTime = await dateTakeStart(session, recordingId);
  // The caller hears first (the same connection keeps order), so its own recorder starts under this id.
  answer({ ok: true, recordingId, recordingStartTime, serverNow: Date.now() });
  io.to(`studio:${sessionId}`).emit('recording-started', {
    sessionId, recordingStartTime, recommendedQuality, recordingId, audioOnly,
    sessionStartTime: session.startedAt?.getTime() || recordingStartTime,
    // The server's clock now, so every device places the take's start on its own clock.
    serverNow: Date.now(),
    guestLocal,
  });
  // Everyone is told in writing too: the chat's "Sam started recording" line and the watch pages (services/recordingAnnounce.ts).
  void announceRecording(sessionId, { on: true, byUserId: socketUserId(socket) }, io);
  track(session.userId, 'recording_started', { audio_only: audioOnly, rehearsal: rehearsalTake }, { dedupeKey: recordingId });
  // A booked guest on stage without the release signed: tell whoever pressed Record; never blocks (services/guestBooking/takeWarning.ts).
  void unsignedOnStage(sessionId, String(session.userId), ready.stage)
    .then((w) => { if (w) socket.emit('release:unsigned', { sessionId, names: w.names, message: w.message }); })
    .catch((e: Error) => logger.warn('Release check at take start failed', { error: e.message }));
  // The show clock went out above with the start the take opened at: again when the real one is noticeably later.
  if (recordingStartTime - opened > CLOCK_RESEND_MS) await broadcastStage(io, sessionId);
  await startServerCopies(io, sessionId, recordingId);
}

/**
 * The take's start, dated when the server answers (rec-black-start, 2026-12-20). No browser records before the
 * start-recording answer or the recording-started broadcast (security review round 8: the server makes the take
 * id), and each recorder's first segment is placed at its offset from this time. Dating the take when the request
 * arrived counted the consent, stage and session writes as recorded time: under load that was seconds, and the
 * stitcher filled them with black and silence at the start of every track (an 11 s black start on a 23 s take).
 * Saved only while this take is still the session's running one.
 */
export async function dateTakeStart(session: ISession, takeId: string, now = Date.now()): Promise<number> {
  session.recordingStartTime = new Date(now);
  await Session.updateOne({ _id: session._id, activeRecordingId: takeId, recordingActive: true }, { $set: { recordingStartTime: session.recordingStartTime } });
  return now;
}

/** The finished show and each person's backup copy; neither ever stops the take. */
async function startServerCopies(io: Server, sessionId: string, recordingId: string): Promise<void> {
  // Its outcome goes to the whole room so every host and producer screen agrees.
  const program = await startProgramRecording(sessionId, recordingId);
  if (program.state !== 'off') io.to(`studio:${sessionId}`).emit('program-recording', { sessionId, recordingId, ...program });
  await startBackupCopies(sessionId, recordingId, await presentUserIds(io, sessionId));
}

export function registerRecordingHandlers(io: Server, socket: Socket): void {
  socket.on('start-recording', async (data: StartData, ack?: unknown) => {
    const answer = answerer(ack);
    try {
      await startTake(io, socket, data, answer);
    } catch (error) {
      logger.error('Error starting recording', { sessionId: data.sessionId, error: (error as Error).message });
      refuse(socket, answer, data.sessionId, COULD_NOT_START);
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
      const endedTake = await endTakeOnSession(session);

      // The room stops first: every recorder ends now, in line with the host's. Stopping the
      // server-side copies waits on LiveKit egress (seconds when it is slow or has failed), and
      // waiting for it here kept everyone else recording that much longer.
      io.to(`studio:${sessionId}`).emit('recording-stopped', {
        sessionId,
        recordingEndTime: session.recordingEndTime?.getTime() ?? Date.now(),
        recordingId,
      });
      void announceRecording(sessionId, { on: false, byUserId: socketUserId(socket) }, io);
      await stopProgramRecording(sessionId);
      await stopBackupCopies(sessionId);
      // The live transcript's last waiting words (services/liveTranscript/live.ts).
      if (endedTake) void endLiveTake(sessionId, endedTake);
      // Timer sources counting the take stop with it (utils/showClock.ts).
      await broadcastStage(io, sessionId);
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
