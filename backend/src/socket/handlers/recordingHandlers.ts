import { endLiveTake } from '../../services/liveTranscript/live';
import { Server, Socket } from 'socket.io';
import { logger } from '../../utils/logger';
import { track } from '../../services/analytics/track';
import Session, { ISession } from '../../models/Session';
import mongoose from 'mongoose';
import { broadcastStage, presentUserIds } from '../../services/stageState';
import { endTalksOf } from '../../services/talkStore';
import { attachTake, consentedAmong, recordHostConsent } from '../../services/recordingConsent';
import { blockingTake, needingConsent, waitingMessage } from '../../utils/recordingConsent';
import { startProgramRecording, stopProgramRecording } from '../../services/programRecording';
import { musicFactsForSession, type TakeMusic } from '../../services/musicFilter';
import { rememberAudioOnlyTake } from '../../services/recordingMode';
import { startBackupCopies, stopBackupCopies } from '../../services/backupCopy';
import { endTakeOnSession, takeControlPayload } from '../../services/takeControl';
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
import { stepTimer, type StepTimer } from '../../utils/stepTimer';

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

/** The session fields a take's start reads: never the whole document (its take stamps, chat and lists grow). */
const START_FIELDS = 'userId projectId kind recordingActive activeRecordingId recordingStartTime rehearsal crew stage stageAsk audioOnly startedAt live';

type GateSession = Pick<ISession, 'userId' | 'crew' | 'stage' | 'stageAsk'>;

/**
 * Everyone on stage must have agreed to be recorded (utils/recordingConsent.ts).
 * Answers who on stage still has to agree (empty when the take may start) and
 * who is on stage. The same rule the stage state applies (services/stageState.ts
 * needConsent), read from the session's own lists and one indexed Consent query:
 * reading the whole stage state (setup, scenes, chat, polls) here made Record wait
 * (rec-start-fast). The host's own record is made once the take started: starting
 * a take in their session is their agreement.
 */
export async function consentGate(session: GateSession, sessionId: string): Promise<{ ids: string[]; names: string[]; stage: string[] }> {
  const hostId = String(session.userId);
  const stage = [hostId, ...(session.stage ?? []).map(String).filter((id) => id !== hostId)];
  const asked = (session.stageAsk ?? []).map(String);
  const guests = (session.crew ?? []).filter((c) => c.role === 'guest').map((c) => String(c.userId));
  const consented = await consentedAmong(sessionId, [...asked, ...stage].filter((id) => id !== hostId));
  const ids = blockingTake(stage, needingConsent({ hostId, stage, asked, guests, consented }));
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

/** A start that passed every rule: what the take needs. */
interface Ready { session: ISession; stage: string[]; music: TakeMusic; guestLocal: boolean; rehearsalTake: boolean }

/** Says no to a start: the acknowledgement and, with a message, the calm line on the caller's screen. */
function refuse(socket: Socket, answer: Answer, sessionId: string, message?: string, waitingFor: string[] = []): void {
  answer({ ok: false, ...(message ? { message } : {}) });
  if (message) socket.emit('recording-blocked', { sessionId, waitingFor, message });
}

/** A take is already running: the caller gets its id, so its recorder joins that take. */
function joinRunning(socket: Socket, answer: Answer, sessionId: string, s: { activeRecordingId?: string; recordingStartTime?: Date }): void {
  answer({ ok: true, recordingId: s.activeRecordingId, recordingStartTime: s.recordingStartTime?.getTime(), serverNow: Date.now() });
  socket.emit('recording-already-active', { sessionId, recordingStartTime: s.recordingStartTime?.getTime() });
}

/**
 * Every read a start's rules need, at once (rec-start-fast): the caller's role, the session, breakout rooms and
 * the recording policy, and, as soon as the session is in, the payer's plan, consent and the take's music facts.
 * Nothing is written here, so reading ahead of a refusal costs only reads.
 */
async function startReads(socket: Socket, sessionId: string, timer: StepTimer) {
  const sessionRead = timer.wrap('session', Session.findById(sessionId).select(START_FIELDS).exec());
  const after = <T>(step: string, fn: (s: ISession) => Promise<T>): Promise<T | null> =>
    sessionRead.then((s) => (s && !s.recordingActive && s.kind !== 'meeting' ? timer.wrap(step, fn(s)) : null));
  const [may, session, breakouts, policy, locked, gate, music] = await Promise.all([
    timer.wrap('role', controlsRecording(socket, sessionId)),
    sessionRead,
    timer.wrap('breakouts', breakoutsOpen(sessionId)),
    timer.wrap('policy', policyForSession(sessionId)),
    // The show's payer, never the person pressing Record: a read-only account (trial ended) records nothing new.
    after('billing', (s) => refuseForSession(s, 'record')),
    after('consent', (s) => consentGate(s, sessionId)),
    after('music', (s) => musicFactsForSession(s)),
  ]);
  return { may, session, breakouts, policy, locked, gate, music };
}

/**
 * Every rule a take's start must pass, decided in the same order as always once the reads are in. Returns what the
 * take needs when it may start; otherwise it has already answered the caller.
 */
async function sessionThatMayRecord(io: Server, socket: Socket, sessionId: string, answer: Answer, timer: StepTimer): Promise<Ready | null> {
  if (!mongoose.Types.ObjectId.isValid(sessionId)) return void answer({ ok: false }), null;
  const r = await startReads(socket, sessionId, timer);
  if (r.may === 'refused') return void refuse(socket, answer, sessionId, HOST_ONLY_MESSAGE), null;
  if (r.may !== 'yes') return void answer({ ok: false }), null;
  const { session } = r;
  // A meeting is never recorded: transcript only.
  if (!session || session.kind === 'meeting') return void answer({ ok: false }), null;
  if (r.locked) {
    answer({ ok: false, message: r.locked.message });
    socket.emit('recording-blocked', blockedPayload(sessionId, r.locked));
    return null;
  }
  if (session.recordingActive) return void joinRunning(socket, answer, sessionId, session), null;
  // A rehearsal is not recorded unless the host chose to keep it (utils/rehearsal.ts).
  const rehearsal = mayRecord(readRehearsal(session.rehearsal));
  if (!rehearsal.ok) return void refuse(socket, answer, sessionId, rehearsal.message), null;
  // Nothing in a breakout is recorded: no take while rooms are open (services/breakouts.ts).
  if (r.breakouts) return void refuse(socket, answer, sessionId, 'Breakout rooms are open. Bring everyone back before recording.'), null;
  if (!r.gate || !r.music) return void refuse(socket, answer, sessionId, COULD_NOT_START), null;
  if (r.gate.ids.length) {
    // Calm, not an error: the take starts once they agree (their screen shows the line).
    refuse(socket, answer, sessionId, waitingMessage(r.gate.names), r.gate.ids);
    // Everyone's stage state catches up, so the guest sees the line and the next Record press is checked locally.
    void broadcastStage(io, sessionId).catch((e: Error) => logger.warn('Stage broadcast after a refused take failed', { sessionId, error: e.message }));
    return null;
  }
  return { session, stage: r.gate.stage, music: r.music, guestLocal: r.policy.guestLocal, rehearsalTake: rehearsal.value.rehearsalTake };
}

/**
 * Claims the session for this take and binds it (security review round 8): the take id is the server's, the
 * selection is stamped and the take's Recording made bound to this session (services/takeSelection.ts
 * stampTakeStart) before anyone is told the take started. One conditional write claims it, only while no take
 * runs, so a double click or two producers make one take, never two; the session document is never saved whole.
 * 'running' when another start won the claim; 'unbound' when it could not be bound (nothing records then).
 */
async function openTake(ready: Ready, takeId: string, quality: Quality, startedAt: number, timer: StepTimer): Promise<'opened' | 'running' | 'unbound'> {
  const { session, music } = ready;
  const sessionId = String(session._id);
  const claim = await timer.wrap('claim', Session.updateOne(
    { _id: session._id, recordingActive: { $ne: true } },
    {
      // Keep music out (utils/musicFilter.ts): fixed for this take, read by the program recording and copied to the Recording.
      $set: { recordingActive: true, recordingStartTime: new Date(startedAt), activeRecordingId: takeId, recordingQuality: quality, recordingMusic: { takeId, ...music } },
      // A new take starts with no countdown and no pauses (services/takeControl.ts resetTakeControl).
      $unset: { recordingCountdown: 1, recordingPausedAt: 1, recordingPauses: 1 },
    },
  ).exec());
  if (!claim.modifiedCount) return 'running';
  Object.assign(session, { recordingActive: true, recordingStartTime: new Date(startedAt), activeRecordingId: takeId });
  const [bound] = await timer.wrap('bind', Promise.all([
    stampTakeStart({ sessionId, projectId: session.projectId, takeId, startedAt: new Date(startedAt), music }),
    // The mode comes from the session, never from the caller: every client records what the server says.
    session.audioOnly ? rememberAudioOnlyTake(sessionId, takeId) : null,
    ready.rehearsalTake ? rememberRehearsalTake(sessionId, takeId) : null,
  ]));
  if (bound) return 'opened';
  await Session.updateOne({ _id: session._id, activeRecordingId: takeId }, { $set: { recordingActive: false } });
  return 'unbound';
}

/** The timing of one Record press, per step (ids and milliseconds only). */
function logTiming(sessionId: string, outcome: string, timer: StepTimer, takeId?: string): void {
  logger.info('Take start timing', { sessionId, ...(takeId ? { takeId } : {}), outcome, ...timer.read() });
}

/** The start-recording event: the server makes the take; every recorder (the host's too) starts from its broadcast. */
async function startTake(io: Server, socket: Socket, data: StartData, answer: Answer): Promise<void> {
  const { sessionId, recommendedQuality } = data;
  const timer = stepTimer();
  const ready = await sessionThatMayRecord(io, socket, sessionId, answer, timer);
  timer.mark('decide');
  if (!ready) return logTiming(sessionId, 'refused', timer);
  const { session } = ready;
  const recordingId = newTakeId();
  const opened = await openTake(ready, recordingId, recommendedQuality, Date.now(), timer);
  timer.mark('open');
  if (opened === 'running') {
    // A start that lost the claim (a double click): join the take that won it.
    const running = await Session.findById(sessionId).select('activeRecordingId recordingStartTime').lean<{ activeRecordingId?: string; recordingStartTime?: Date }>();
    joinRunning(socket, answer, sessionId, running ?? {});
    return logTiming(sessionId, 'joined', timer);
  }
  if (opened === 'unbound') return refuse(socket, answer, sessionId, COULD_NOT_START), logTiming(sessionId, 'unbound', timer);
  const audioOnly = Boolean(session.audioOnly);
  const recordingStartTime = await dateTakeStart(session, recordingId);
  // The caller hears first (the same connection keeps order), so its own recorder starts under this id.
  answer({ ok: true, recordingId, recordingStartTime, serverNow: Date.now() });
  // Every recorder, the host's too, starts on this broadcast. Off: guests' and producers' browsers keep no local copy.
  io.to(`studio:${sessionId}`).emit('recording-started', {
    sessionId, recordingStartTime, recommendedQuality, recordingId, audioOnly,
    sessionStartTime: session.startedAt?.getTime() || recordingStartTime,
    // The server's clock now, so every device places the take's start on its own clock.
    serverNow: Date.now(),
    guestLocal: ready.guestLocal,
  });
  timer.mark('answer');
  logTiming(sessionId, 'started', timer, recordingId);
  await afterTakeStarted(io, socket, ready, recordingId);
}

/**
 * Bookkeeping once the take runs (rec-start-fast): none of it decides whether the take may start, so none of it
 * delays the answer. Each part is awaited and its failure logged; none ends the take.
 */
async function afterTakeStarted(io: Server, socket: Socket, ready: Ready, recordingId: string): Promise<void> {
  const { session, stage } = ready;
  const sessionId = String(session._id);
  const hostId = String(session.userId);
  const timer = stepTimer();
  // Everyone is told in writing too: the chat's "Sam started recording" line and the watch pages (services/recordingAnnounce.ts).
  void announceRecording(sessionId, { on: true, byUserId: socketUserId(socket) }, io);
  track(session.userId, 'recording_started', { audio_only: Boolean(session.audioOnly), rehearsal: ready.rehearsalTake }, { dedupeKey: recordingId });
  // A booked guest on stage without the release signed: tell whoever pressed Record; never blocks (services/guestBooking/takeWarning.ts).
  void unsignedOnStage(sessionId, hostId, stage)
    .then((w) => { if (w) socket.emit('release:unsigned', { sessionId, names: w.names, message: w.message }); })
    .catch((e: Error) => logger.warn('Release check at take start failed', { error: e.message }));
  const parts: Array<[string, () => Promise<unknown>]> = [
    // The consent log: the host's own record (starting the take is their agreement), then the take on everyone's on stage.
    ['consent-log', async () => { await recordHostConsent(session); await attachTake(sessionId, stage, recordingId); }],
    // The host's mic is now on tape: a private talk they were in ends; the stage (and its show clock) goes out with the take's start.
    ['talks-and-stage', async () => { await endTalksOf(sessionId, hostId); await broadcastStage(io, sessionId); }],
    ['server-copies', () => startServerCopies(io, sessionId, recordingId)],
  ];
  const results = await Promise.allSettled(parts.map(([step, run]) => timer.wrap(step, run())));
  results.forEach((r, i) => {
    if (r.status === 'rejected') logger.error('Take start follow-up failed', { sessionId, takeId: recordingId, step: parts[i][0], error: (r.reason as Error)?.message });
  });
  logger.info('Take start follow-up timing', { sessionId, takeId: recordingId, ...timer.read() });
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
