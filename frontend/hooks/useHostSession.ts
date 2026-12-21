import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

import { useRecording } from '@/contexts/RecordingContext';
import { useMediaSettings } from '@/contexts/MediaSettingsContext';
import { useResilientStudio } from '@/contexts/ResilientStudioContext';
import { useSocket } from '@/contexts/SocketContext';
import { useToast } from '@/contexts/ToastContext';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { useDistributedRecording } from '@/hooks/useDistributedRecording';
import { useConsentGate } from '@/hooks/useConsentGate';
import { useReleaseWarning } from '@/hooks/useReleaseWarning';
import { resolveUserId, resolveUserName } from '@/lib/auth/user';
import { connectionStateManager } from '@/lib/connection/ConnectionStateManager';
import { RecordingErrorHandler, type RecordingError } from '@/lib/errors/RecordingErrorHandler';
import { recordingModeStore } from '@/lib/studio/recordingModeStore';
import { isRoleReload } from '@/lib/studio/roleReload';
import { pickTakeStreams } from '@/lib/recording/takeStreams';
import { skippedOf } from '@/lib/recording/recordSelection';
import { stageStore } from '@/lib/studio/stageStore';
import { musicStream } from '@/lib/audio/musicBus';
import { leaveWarning } from '@/lib/recording/uploadProgress';
import { uploadProgressStore } from '@/lib/recording/uploadProgressStore';
import { hostTrackMissing } from '@/lib/recording/takeTrigger';
import { logger } from '@/lib/logger';
import { endForEveryone } from '@/lib/studio/endFlow';
import { takeClockNow } from '@/lib/studio/takeControlStore';
import { useTakeControls } from '@/hooks/useTakeControls';

import { recordingOrchestrator } from '@/lib/recording/RecordingOrchestrator';
import { requestTake, type StartTakeAck } from '@/lib/recording/requestTake';
import { takeOriginFrom } from '@/lib/recording/takeOrigin';
import type { ParticipantTimeoutPayload } from '@/types/studio-events';
import { isOwnRemoval } from '@/lib/studio/timeoutRemoval';

/**
 * A join that fails goes back to the green room at the same address, where a
 * camera or mic problem is explained with a one-click fix. It used to go to
 * /studio/setup/<id>, a page that no longer exists (a 404), e.g. when Safari
 * asked for the camera again after a refresh and the answer took over 30 s.
 */
function backToGreenRoom(sessionId: string): void {
  try { sessionStorage.removeItem(`cue:entered:${sessionId}`); } catch { /* per tab only */ }
  window.location.assign(`/studio/${sessionId}`);
}

/**
 * meeting: a meeting room, where a producer is a co-host who joins with the mic and camera they
 * chose in the green room like everyone else (in a show a producer publishes no camera).
 */
export function useHostSession(sessionId: string, role: 'host' | 'guest' | 'producer', opts: { meeting?: boolean } = {}) {
  const showProducer = role === 'producer' && opts.meeting !== true;
  const router = useRouter();
  const { user, loading: userLoading } = useUserProfile();
  const { socket, isConnected } = useSocket();
  const { showToast } = useToast();
  const { settings: mediaSettings } = useMediaSettings();
  const mediaSettingsRef = useRef(mediaSettings);
  mediaSettingsRef.current = mediaSettings;

  const {
    participants, localStream, localRecordStream, localMicStream, localScreenStream, localExtraScreens,
    isCameraOn, isMicOn, hasRaisedHand, isScreenSharing,
    joinSession, leaveSession, toggleCamera, toggleMic, toggleRaiseHand, sendReaction,
    startScreenShare, stopScreenShare, isAutoRejoining, isReconnecting, reconnectAttempt,
    maxRetries, connectionState, connectionQuality, connectionMetrics,
    isRecording: roomIsRecording, isLocalRecording,
  } = useResilientStudio();

  const {
    isRecording: localIsRecording, startRecording, stopRecording, recordingState, currentRecording,
    qualitySettings, getRecordingDuration, startSession: startRecordingSession,
  } = useRecording();

  // The host's own recorder drives RecordingContext; a guest's recorder is
  // started by the room's recording-started event and reported on the studio
  // context. Either one means this person is being recorded.
  const isRecording = localIsRecording || roomIsRecording;
  // The host's own track: started by their Record press or by the room's take (a producer's Record).
  const selfRecording = localIsRecording || isLocalRecording;
  useHostTrackWarning(role, roomIsRecording, selfRecording, showToast);
  const [isJoined, setIsJoined] = useState(false);
  const [error] = useState<string | null>(null);
  const hasJoinedRef = useRef(false);
  const isJoiningRef = useRef(false);
  const leaveStudioRef = useRef(leaveSession);

  const [isRecordingTransitioning, setIsRecordingTransitioning] = useState(false);


  const [showErrorRecovery, setShowErrorRecovery] = useState(false);
  const [currentError, setCurrentError] = useState<RecordingError | null>(null);
  const [errorRetryAction, setErrorRetryAction] = useState<(() => void) | null>(null);

  const { settings: recordingSettings, updateSettings: updateRecordingSettings } = useDistributedRecording();

  useEffect(() => {
    leaveStudioRef.current = leaveSession;
  }, [leaveSession]);

  useEffect(() => {
    if (
      hasJoinedRef.current || isJoiningRef.current || userLoading || !user || !isConnected ||
      isAutoRejoining || connectionStateManager.isJoining() || connectionStateManager.isInSession(sessionId)
    ) return;

    isJoiningRef.current = true;

    const autoJoin = async () => {
      try {
        const configStr = sessionStorage.getItem('studio_setup_config');
        const config = configStr ? (JSON.parse(configStr) as { userName?: string }) : null;
        const userName = config?.userName || resolveUserName(user, 'Host');

        const withTimeout = <T,>(promise: Promise<T>, ms: number, name: string): Promise<T> =>
          Promise.race([
            promise,
            new Promise<T>((_, reject) =>
              setTimeout(() => reject(new Error(`${name} timed out after ${ms}ms`)), ms)
            ),
          ]);

        await withTimeout(
          // Camera and mic as the person left them in the green room (it used to always open both).
          // Producers publish no camera, and their mic only as a muted push-to-talk track (components/studio/producer/useTalkback.ts).
          joinSession(sessionId, resolveUserId(user) || 'test-user', userName, role, showProducer ? { isCameraOn: false, isMicOn: false } : { isCameraOn: mediaSettingsRef.current.cameraEnabled !== false, isMicOn: mediaSettingsRef.current.microphoneEnabled !== false }),
          30000,
          'joinSession'
        );

        try {
          await withTimeout(Promise.resolve(startRecordingSession(sessionId)), 15000, 'startRecordingSession');
        } catch (err) {
          logger.error('[Host] Failed to initialize recording session:', err as Error);
        }

        hasJoinedRef.current = true;
        setIsJoined(true);
        isJoiningRef.current = false;
        sessionStorage.removeItem('studio_setup_config');
        localStorage.removeItem('opus_studio_last_session');
      } catch (err) {
        logger.error('[Host] Failed to join studio:', err as Error);
        isJoiningRef.current = false;
        showToast('error', 'Could not join the studio. Check your camera and mic, then try again.');
        connectionStateManager.leave().catch(e => logger.error('Leave error', e));
        setTimeout(() => backToGreenRoom(sessionId), 1500);
      }
    };

    autoJoin();
  }, [user, userLoading, isConnected, isAutoRejoining, joinSession, startRecordingSession, sessionId, role, showProducer, router, showToast]);

  // Detect stuck join state (stale ConnectionStateManager) and redirect to setup
  useEffect(() => {
    if (isJoined || hasJoinedRef.current || isAutoRejoining || userLoading || !user || !isConnected) return;

    const timeout = setTimeout(() => {
      if (
        !hasJoinedRef.current && !isJoiningRef.current &&
        (connectionStateManager.isJoining() || connectionStateManager.isInSession(sessionId))
      ) {
        connectionStateManager.leave().catch(e => logger.error('Leave error', e));
        backToGreenRoom(sessionId);
      }
    }, 10000);

    return () => clearTimeout(timeout);
  }, [sessionId, isJoined, user, userLoading, isConnected, isAutoRejoining, router]);

  useEffect(() => {
    if (!socket || !user) return;

    const handleTimeoutRemoval = (data: ParticipantTimeoutPayload) => {
      if (!data.userId) return;
      // A removal names the socket that timed out. Another socket of this person (this tab after a reconnect, an
      // earlier tab or the previous visit) timing out never sends this tab home (lib/studio/timeoutRemoval.ts).
      if (isOwnRemoval(data, resolveUserId(user), socket.id)) {
        showToast('error', 'Connection lost - You were removed from the session', 5000);
        setTimeout(async () => {
          try {
            await router.push('/dashboard');
          } catch {
            window.location.href = '/dashboard';
          }
        }, 2000);
      }
    };

    socket.on('participant-timeout-removed', handleTimeoutRemoval);
    return () => { socket.off('participant-timeout-removed', handleTimeoutRemoval); };
  }, [socket, user, router, showToast]);

  useEffect(() => {
    // A guest leaving never ends the session: they are only asked while their own take is recording or uploading.
    // Same words as the status line (lib/recording/uploadProgress.ts leaveWarning): uploading means keep the tab open.
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      const message = leaveWarning({ role, recording: isRecording, upload: uploadProgressStore.get(), othersHere: participants.size > 0 });
      if (!message || isRoleReload()) return;
      e.preventDefault();
      e.returnValue = message;
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [participants.size, role, isRecording]);

  const handleEndSession = () => endForEveryone({
    sessionId,
    emitEnd: (id, answered) => { socket?.timeout(5000).emit('end-session', id, (err: Error | null, reply: unknown) => answered(err ? { ok: false } : reply)); },
    stopOwnRecording: () => (localRecordingRef.current ? stopRecordingRef.current() : recordingOrchestrator.stop()),
    leave: () => leaveStudioRef.current(),
    navigate: (path) => router.push(path),
    log: (message, data) => logger.info(message, data),
  });

  const showEnhancedError = (error: Error | string, context: string, retryAction?: () => void) => {
    const enhancedError = RecordingErrorHandler.handleError(error, context);
    const toastMessage = RecordingErrorHandler.formatForToast(enhancedError);
    showToast(enhancedError.severity === 'warning' ? 'warning' : 'error', toastMessage.message);
    setCurrentError(enhancedError);
    setErrorRetryAction(() => retryAction || null);
    setShowErrorRecovery(true);
    logger.error(`[${context}]`, enhancedError);
  };

  const localRecordingRef = useRef(localIsRecording);
  localRecordingRef.current = localIsRecording;
  const stopRecordingRef = useRef(stopRecording);
  stopRecordingRef.current = stopRecording;
  const hostStoppingRef = useRef(false);
  // Everyone on stage agrees to be recorded before a take starts (hooks/useConsentGate.ts).
  const takeMustWait = useConsentGate({
    socket, participants, notify: (m, action) => showToast('info', m, action ? 10000 : 5000, action),
  });

  // A booked guest on stage has not signed the release: warn, never block (hooks/useReleaseWarning.ts).
  useReleaseWarning(socket, (m) => showToast('warning', m, 8000));

  // The room's current recording id, so a producer can stop what the host started,
  // and when it began, so a producer's timer shows the room's time.
  const roomRecordingIdRef = useRef<string | null>(null);
  const [roomStartedAt, setRoomStartedAt] = useState<number | null>(null);
  // The recording clock in ms, read by the clock text itself (useTickingValue) so the studio is not re-rendered
  // every tick: the room's take clock first (pauses left out), else this tab's own recorder (getRecordingDuration
  // is in seconds), else the room's start time. Guests and a host whose take a producer started use the last one.
  const clockRef = useRef<() => number>(() => 0);
  clockRef.current = () => {
    const take = takeClockNow();
    if (take !== null) return take;
    if (recordingState === 'recording' || recordingState === 'paused') return getRecordingDuration() * 1000;
    if (roomStartedAt !== null && !(role === 'host' && localIsRecording)) return Math.max(0, Date.now() - roomStartedAt);
    return 0;
  };
  const readRecordingMs = useCallback(() => clockRef.current(), []);
  useEffect(() => {
    if (!socket) return;
    const onStarted = (d: { recordingId?: string; recordingStartTime?: number }) => {
      roomRecordingIdRef.current = d.recordingId ?? null;
      setRoomStartedAt(d.recordingStartTime ?? Date.now());
    };
    const onSync = (d: { recordingInProgress?: boolean; recordingId?: string | null; recordingStartTime?: number | null }) => {
      if (!d.recordingInProgress) return;
      roomRecordingIdRef.current = d.recordingId ?? null;
      setRoomStartedAt(d.recordingStartTime ?? Date.now());
    };
    const onStopped = () => {
      roomRecordingIdRef.current = null;
      setRoomStartedAt(null);
      // A producer stopped the take the host started: wind the host's recorder down the same way as the host's own Stop.
      if (role === 'host' && localRecordingRef.current && !hostStoppingRef.current) stopRecordingRef.current().catch((err: unknown) => logger.error('[Host] stop after the room stopped failed', err as Error));
    };
    socket.on('recording-started', onStarted);
    socket.on('recording-state-sync', onSync);
    socket.on('recording-stopped', onStopped);
    return () => { socket.off('recording-started', onStarted); socket.off('recording-state-sync', onSync); socket.off('recording-stopped', onStopped); };
  }, [socket, role]);

  // The server makes the take and its id (lib/recording/requestTake.ts). A refusal it explains arrives as
  // recording-blocked (said by useConsentGate); only a start that got no answer is said here.
  const askForTake = async (): Promise<StartTakeAck> => {
    const ack = await requestTake(socket, { sessionId, recommendedQuality: { videoQuality: qualitySettings.videoQuality, audioQuality: qualitySettings.audioQuality } });
    if (ack.noAnswer) showToast('error', 'The take did not start. Check your connection and try again.');
    return ack;
  };

  // Producers run the recording but are never recorded themselves (off camera).
  const producerRecording = (start: boolean) => {
    if (start) {
      void askForTake();
    } else if (roomRecordingIdRef.current) {
      socket?.emit('stop-recording', { sessionId, recordingId: roomRecordingIdRef.current });
    }
  };

  // Starts the take now; Record runs it after the countdown (hooks/useTakeControls.ts).
  const startTakeNow = async () => {
    if (takeMustWait()) return;
    if (role === 'producer') { producerRecording(true); return; }
    setIsRecordingTransitioning(true);
    try {
      // Audio only: the mic alone, whatever the camera is doing (lib/recording/takeStreams.ts).
      // A shared screen is its own track, as for guests and for the host's take started by a producer (useGuestRecordingTrigger).
      const audioOnly = recordingModeStore.get().audioOnly;
      const skip = skippedOf(stageStore.get().state?.recordSkip, resolveUserId(user));
      const streams = pickTakeStreams({ isCameraOn, isMicOn, localStream: localRecordStream ?? localStream, localMicStream, localScreenStream, localExtraScreens, music: musicStream() }, { audioOnly, withScreen: true, skip });

      if (Object.keys(streams).length === 0) {
        throw new Error(audioOnly ? 'Cannot start recording: Please connect a microphone first' : 'Cannot start recording: Please enable camera or microphone first');
      }

      // The server makes the take (its id, what is recorded, the take bound to this session); this recorder then
      // starts under the server's id, placed on the take's start like every other one (lib/recording/takeOrigin.ts).
      const ack = await askForTake();
      if (!ack.ok || !ack.recordingId) return;
      await startRecording(streams, { recordingId: ack.recordingId, takeOrigin: takeOriginFrom({ recordingStartTime: ack.recordingStartTime, participantJoinTime: ack.serverNow }) });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      logger.error('[Host] Failed to start recording:', error);
      showEnhancedError(error, 'Start Recording', () => void startTakeNow());
    } finally {
      setIsRecordingTransitioning(false);
    }
  };

  const takeControls = useTakeControls({
    socket, sessionId, startNow: startTakeNow, mustWait: takeMustWait,
    takeId: () => roomRecordingIdRef.current ?? recordingOrchestrator.getRecordingTakeId(),
  });
  const handleStartRecording = takeControls.begin;

  const handleStopRecording = async () => {
    if (role === 'producer') { producerRecording(false); return; }
    setIsRecordingTransitioning(true);
    hostStoppingRef.current = true;
    try {
      // The room's take first: a producer may have started it (this tab's own recording id is then an older take),
      // and after a page refresh this tab never started it itself.
      const recordingId = roomRecordingIdRef.current ?? recordingOrchestrator.getCurrentRecordingId() ?? currentRecording?.id ?? undefined;

      // Tell the room first: everyone (and the server's finished-show recording) stops at the moment
      // the host clicked, not after the host's own recorder has wound down.
      if (recordingId) socket?.emit('stop-recording', { sessionId, recordingId });
      await stopRecording();
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      logger.error('[Host] Failed to stop recording:', error);
      showEnhancedError(error, 'Stop Recording', () => handleStopRecording());
    } finally {
      setIsRecordingTransitioning(false);
      hostStoppingRef.current = false;
    }
  };

  return {
    user, userLoading, isJoined, error,
    isRecording, selfRecording, readRecordingMs, isRecordingTransitioning, currentRecording,
    qualitySettings, recordingState, recordingSettings, updateRecordingSettings,
    handleStartRecording, handleStopRecording, handleEndSession, takeControls,
    participants, localStream, localMicStream, localScreenStream,
    isCameraOn, isMicOn, hasRaisedHand,
    contextIsScreenSharing: isScreenSharing, toggleCamera, toggleMic, toggleRaiseHand, sendReaction,
    contextStartScreenShare: startScreenShare, contextStopScreenShare: stopScreenShare,
    isAutoRejoining, isReconnecting, reconnectAttempt, maxRetries,
    connectionState, connectionQuality, connectionMetrics,
    socket, showToast,
    showErrorRecovery, setShowErrorRecovery,
    currentError, setCurrentError, errorRetryAction, setErrorRetryAction,
    leaveSession,
  };
}

const HOST_TRACK_GRACE_MS = 6000;

/** Says so when the room records the take but the host's own recorder did not start (no silent missing track). */
function useHostTrackWarning(role: 'host' | 'guest' | 'producer', roomRecording: boolean, selfRecording: boolean, notify: (type: 'warning', message: string) => void): void {
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  const missing = hostTrackMissing({ role, roomRecording, selfRecording });
  useEffect(() => {
    if (!missing) return;
    const id = setTimeout(() => notifyRef.current('warning', 'The take is recording, but your own recorder did not start. Check your camera and mic.'), HOST_TRACK_GRACE_MS);
    return () => clearTimeout(id);
  }, [missing]);
}
