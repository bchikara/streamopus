import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

import { useRecording } from '@/contexts/RecordingContext';
import { useResilientStudio } from '@/contexts/ResilientStudioContext';
import { useSocket } from '@/contexts/SocketContext';
import { useToast } from '@/contexts/ToastContext';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { useDistributedRecording } from '@/hooks/useDistributedRecording';
import { resolveUserId, resolveUserName } from '@/lib/auth/user';
import { connectionStateManager } from '@/lib/connection/ConnectionStateManager';
import { RecordingErrorHandler, type RecordingError } from '@/lib/errors/RecordingErrorHandler';
import { logger } from '@/lib/logger';
import { uploadQueueManager } from '@/lib/upload/UploadQueueManager';

import { recordingOrchestrator } from '@/lib/recording/RecordingOrchestrator';
import type { JoinRequestPayload, ParticipantTimeoutPayload } from '@/types/studio-events';

export function useHostSession(sessionId: string, role: 'host' | 'guest' | 'producer') {
  const router = useRouter();
  const { user, loading: userLoading } = useUserProfile();
  const { socket, isConnected } = useSocket();
  const { showToast } = useToast();

  const {
    participants, localStream, localMicStream, localScreenStream,
    isCameraOn, isMicOn, hasRaisedHand, isScreenSharing,
    joinSession, leaveSession, toggleCamera, toggleMic, toggleRaiseHand, sendReaction,
    startScreenShare, stopScreenShare, isAutoRejoining, isReconnecting, reconnectAttempt,
    maxRetries, connectionState, connectionQuality, connectionMetrics,
    isRecording: roomIsRecording,
  } = useResilientStudio();

  const {
    isRecording: localIsRecording, startRecording, stopRecording, recordingState, currentRecording,
    qualitySettings, getRecordingDuration, startSession: startRecordingSession,
  } = useRecording();

  // The host's own recorder drives RecordingContext; a guest's recorder is
  // started by the room's recording-started event and reported on the studio
  // context. Either one means this person is being recorded.
  const isRecording = localIsRecording || roomIsRecording;
  const [recordingDuration, setRecordingDuration] = useState(0);
  const [isJoined, setIsJoined] = useState(false);
  const [error] = useState<string | null>(null);
  const hasJoinedRef = useRef(false);
  const isJoiningRef = useRef(false);
  const leaveStudioRef = useRef(leaveSession);

  const [isRecordingTransitioning, setIsRecordingTransitioning] = useState(false);
  const [completedRecordingData, setCompletedRecordingData] = useState<{
    recordingId: string;
    startTime: number;
    endTime: number;
  } | null>(null);

  const [joinRequests, setJoinRequests] = useState<JoinRequestPayload[]>([]);

  const [showRecordingSettings, setShowRecordingSettings] = useState(false);
  const [showRecordingAnalytics, setShowRecordingAnalytics] = useState(false);
  const [showErrorRecovery, setShowErrorRecovery] = useState(false);
  const [currentError, setCurrentError] = useState<RecordingError | null>(null);
  const [errorRetryAction, setErrorRetryAction] = useState<(() => void) | null>(null);

  const { settings: recordingSettings, updateSettings: updateRecordingSettings } = useDistributedRecording();

  useEffect(() => {
    leaveStudioRef.current = leaveSession;
  }, [leaveSession]);

  useEffect(() => {
    // recordingDuration is in milliseconds, like the producer's room clock below;
    // getRecordingDuration() returns seconds.
    if (recordingState === 'recording') {
      setRecordingDuration(getRecordingDuration() * 1000);
      const interval = setInterval(() => setRecordingDuration(getRecordingDuration() * 1000), 1000);
      return () => clearInterval(interval);
    } else if (recordingState === 'paused') {
      setRecordingDuration(getRecordingDuration() * 1000);
    } else {
      setRecordingDuration(0);
    }
  }, [recordingState, getRecordingDuration]);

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
          joinSession(sessionId, resolveUserId(user) || 'test-user', userName, role),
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
        showToast('error', 'Failed to join studio. Redirecting to setup...');
        connectionStateManager.leave().catch(e => logger.error('Leave error', e));
        setTimeout(() => router.push(`/studio/setup/${sessionId}`), 1500);
      }
    };

    autoJoin();
  }, [user, userLoading, isConnected, isAutoRejoining, joinSession, startRecordingSession, sessionId, role, router, showToast]);

  // Detect stuck join state (stale ConnectionStateManager) and redirect to setup
  useEffect(() => {
    if (isJoined || hasJoinedRef.current || isAutoRejoining || userLoading || !user || !isConnected) return;

    const timeout = setTimeout(() => {
      if (
        !hasJoinedRef.current && !isJoiningRef.current &&
        (connectionStateManager.isJoining() || connectionStateManager.isInSession(sessionId))
      ) {
        connectionStateManager.leave().catch(e => logger.error('Leave error', e));
        router.push(`/studio/setup/${sessionId}`);
      }
    }, 10000);

    return () => clearTimeout(timeout);
  }, [sessionId, isJoined, user, userLoading, isConnected, isAutoRejoining, router]);

  useEffect(() => {
    if (!socket) return;

    const handleJoinRequest = (data: JoinRequestPayload) =>
      setJoinRequests(prev => [...prev, data]);
    const handleJoinRequestRemoved = (data: { socketId: string }) =>
      setJoinRequests(prev => prev.filter(r => r.socketId !== data.socketId));

    socket.on('join-request', handleJoinRequest);
    socket.on('join-request-removed', handleJoinRequestRemoved);
    return () => {
      socket.off('join-request', handleJoinRequest);
      socket.off('join-request-removed', handleJoinRequestRemoved);
    };
  }, [socket]);

  useEffect(() => {
    if (!socket || !user) return;

    const handleTimeoutRemoval = (data: ParticipantTimeoutPayload) => {
      if (!data.userId) return;
      if (data.userId === resolveUserId(user)) {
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
    const unsubscribe = uploadQueueManager.onRecordingComplete((completedRecordingId: string) => {
      if (completedRecordingData?.recordingId === completedRecordingId) {
        showToast('success', 'All uploads complete! View your recording analytics.');
        setShowRecordingAnalytics(true);
      }
    });
    return () => unsubscribe();
  }, [completedRecordingData, showToast]);

  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (participants.size > 0) {
        e.preventDefault();
        e.returnValue = 'If you leave, the session will end for all participants. Are you sure?';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [participants.size]);

  const handleApproveJoinRequest = (socketId: string) => {
    socket?.emit('approve-join-request', { sessionId, socketId });
    setJoinRequests(prev => prev.filter(r => r.socketId !== socketId));
  };

  const handleRejectJoinRequest = (socketId: string) => {
    socket?.emit('reject-join-request', { sessionId, socketId });
    setJoinRequests(prev => prev.filter(r => r.socketId !== socketId));
  };

  const handleEndSession = () => {
    socket?.emit('end-session', sessionId);
    leaveStudioRef.current();
    router.push('/dashboard');
  };

  const showEnhancedError = (error: Error | string, context: string, retryAction?: () => void) => {
    const enhancedError = RecordingErrorHandler.handleError(error, context);
    const toastMessage = RecordingErrorHandler.formatForToast(enhancedError);
    showToast(enhancedError.severity === 'warning' ? 'warning' : 'error', toastMessage.message);
    setCurrentError(enhancedError);
    setErrorRetryAction(() => retryAction || null);
    setShowErrorRecovery(true);
    logger.error(`[${context}]`, enhancedError);
  };

  // The room's current recording id, so a producer can stop what the host started,
  // and when it began, so a producer's timer shows the room's time.
  const roomRecordingIdRef = useRef<string | null>(null);
  const [roomStartedAt, setRoomStartedAt] = useState<number | null>(null);
  useEffect(() => {
    if (role !== 'producer' || roomStartedAt === null) return;
    const tick = () => setRecordingDuration(Date.now() - roomStartedAt);
    tick();
    const id = setInterval(tick, 1000);
    return () => { clearInterval(id); setRecordingDuration(0); };
  }, [role, roomStartedAt]);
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
    const onStopped = () => { roomRecordingIdRef.current = null; setRoomStartedAt(null); };
    socket.on('recording-started', onStarted);
    socket.on('recording-state-sync', onSync);
    socket.on('recording-stopped', onStopped);
    return () => { socket.off('recording-started', onStarted); socket.off('recording-state-sync', onSync); socket.off('recording-stopped', onStopped); };
  }, [socket]);

  // Producers run the recording but are never recorded themselves (off camera).
  const producerRecording = (start: boolean) => {
    if (start) {
      const recordingId = `rec-${Date.now()}-${resolveUserId(user) ?? 'producer'}`;
      socket?.emit('start-recording', {
        sessionId, recordingId,
        recommendedQuality: { videoQuality: qualitySettings.videoQuality, audioQuality: qualitySettings.audioQuality },
      });
    } else if (roomRecordingIdRef.current) {
      socket?.emit('stop-recording', { sessionId, recordingId: roomRecordingIdRef.current });
    }
  };

  const handleStartRecording = async () => {
    if (role === 'producer') { producerRecording(true); return; }
    setIsRecordingTransitioning(true);
    try {
      const streams: Record<string, MediaStream> = {};

      if (isCameraOn && localStream && localStream.getVideoTracks().some((t) => t.enabled)) {
        // localStream from LiveKit already includes mic, so this is camera+audio.
        streams.camera = localStream;
      } else if (isMicOn && localMicStream && localMicStream.getAudioTracks().some((t) => t.enabled)) {
        streams.audio = localMicStream;
      }

      if (Object.keys(streams).length === 0) {
        throw new Error('Cannot start recording: Please enable camera or microphone first');
      }

      // startRecording returns the recordingId so we emit the same one to other participants.
      const result = await startRecording(streams);
      const recordingId = result?.recordingId || `rec-${Date.now()}`;

      socket?.emit('start-recording', {
        sessionId,
        recordingId,
        recommendedQuality: { videoQuality: qualitySettings.videoQuality, audioQuality: qualitySettings.audioQuality },
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      logger.error('[Host] Failed to start recording:', error);
      showEnhancedError(error, 'Start Recording', () => handleStartRecording());
    } finally {
      setIsRecordingTransitioning(false);
    }
  };

  const handleStopRecording = async () => {
    if (role === 'producer') { producerRecording(false); return; }
    setIsRecordingTransitioning(true);
    try {
      // After a page refresh this tab never started the take itself: fall back to the take the room
      // reported (recording-state-sync), or the room would keep recording everyone else.
      const recordingId = currentRecording?.id ?? recordingOrchestrator.getCurrentRecordingId() ?? roomRecordingIdRef.current ?? undefined;
      const recordingStartTime = currentRecording?.startTime || Date.now();

      // Tell the room first: everyone (and the server's finished-show recording) stops at the moment
      // the host clicked, not after the host's own recorder has wound down.
      if (recordingId) socket?.emit('stop-recording', { sessionId, recordingId });
      const endTime = Date.now();

      await stopRecording();

      if (recordingId) setCompletedRecordingData({ recordingId, startTime: recordingStartTime, endTime });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      logger.error('[Host] Failed to stop recording:', error);
      showEnhancedError(error, 'Stop Recording', () => handleStopRecording());
    } finally {
      setIsRecordingTransitioning(false);
    }
  };

  return {
    user, userLoading, isJoined, error, joinRequests,
    isRecording, recordingDuration, isRecordingTransitioning, currentRecording,
    qualitySettings, recordingState, recordingSettings, updateRecordingSettings, completedRecordingData,
    handleStartRecording, handleStopRecording, handleApproveJoinRequest, handleRejectJoinRequest, handleEndSession,
    participants, localStream, localMicStream, localScreenStream,
    isCameraOn, isMicOn, hasRaisedHand,
    contextIsScreenSharing: isScreenSharing, toggleCamera, toggleMic, toggleRaiseHand, sendReaction,
    contextStartScreenShare: startScreenShare, contextStopScreenShare: stopScreenShare,
    isAutoRejoining, isReconnecting, reconnectAttempt, maxRetries,
    connectionState, connectionQuality, connectionMetrics,
    socket, showToast,
    showRecordingSettings, setShowRecordingSettings,
    showRecordingAnalytics, setShowRecordingAnalytics,
    showErrorRecovery, setShowErrorRecovery,
    currentError, setCurrentError, errorRetryAction, setErrorRetryAction,
    leaveSession,
  };
}
