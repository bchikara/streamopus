'use client';

import { useCallback, useEffect, useRef } from 'react';
import type { Socket } from 'socket.io-client';

import { logger } from '@/lib/logger';
import { recordingOrchestrator } from '@/lib/recording/RecordingOrchestrator';
import { resolveUserId } from '@/lib/auth/user';
import { stageStore } from '@/lib/studio/stageStore';

import type { RecordingQualitySettings, StreamType } from '@/types/recording';
import type { RecordingStartedPayload } from '@/types/studio-events';

interface UseGuestRecordingTriggerOptions {
  socket: Socket | null;
  role: 'host' | 'producer' | 'guest';
  user: { id?: string; _id?: string } | null;
  projectIdForSession: string | null;
  isCameraOn: boolean;
  isMicOn: boolean;
  localStream: MediaStream | null;
  localMicStream: MediaStream | null;
  localScreenStream: MediaStream | null;
  onRecordingStateChange: (isRecording: boolean) => void;
}

const DEFAULT_VIDEO_QUALITY = '1080p';
const DEFAULT_AUDIO_QUALITY = 'high';
const STREAMING_QUALITY = '720p';

/**
 * Drives the local recording orchestrator from server signals:
 *  - `recording-started` broadcast when the host starts recording, and
 *  - `recording-state-sync` recovery response after a (re)join while recording
 *    is already active (emitted in response to `query-recording-state`).
 *
 * Works for every role. The host's own recording is started directly in
 * useHostSession before its `start-recording` emit; when the resulting
 * `recording-started` echo (or a later sync) arrives, the orchestrator's
 * in-progress guard makes it a no-op rather than restarting and dropping the
 * current segment. The same guard makes reconnect/late-join idempotent.
 */
export function useGuestRecordingTrigger(options: UseGuestRecordingTriggerOptions): void {
  const {
    socket, role, user, projectIdForSession,
    isCameraOn, isMicOn, localStream, localMicStream, localScreenStream,
    onRecordingStateChange,
  } = options;

  // Start (or resume) local recording from a recording-start/sync payload.
  // Idempotent: skips if already recording the same recordingId.
  const startLocalRecording = useCallback(async (
    recordingId: string,
    sessionId: string,
    recommendedQuality?: { videoQuality?: string; audioQuality?: string },
  ) => {
    if (recordingOrchestrator.isRecording()) {
      if (recordingOrchestrator.getCurrentRecordingId() === recordingId) {
        // Already recording this exact recording — don't restart and lose the segment.
        return;
      }
      logger.warn('[Recording] sync for a different recordingId while active — ignoring to avoid restart', {
        active: recordingOrchestrator.getCurrentRecordingId(), incoming: recordingId,
      });
      return;
    }

    const participantId = resolveUserId(user);
    if (!participantId) {
      logger.warn('[Recording] no user — cannot start local recording');
      return;
    }
    if (!projectIdForSession) {
      logger.warn('[Recording] no project linked to session — cannot start local recording');
      return;
    }

    const streams: Partial<Record<StreamType, MediaStream>> = {};
    if (isCameraOn && localStream && localStream.getVideoTracks().some(t => t.enabled)) {
      // localStream already includes the mic track from LiveKitManager.
      streams.camera = localStream;
    } else if (isMicOn && localMicStream && localMicStream.getAudioTracks().some(t => t.enabled)) {
      streams.audio = localMicStream;
    }
    if (localScreenStream) streams.screen = localScreenStream;

    if (Object.keys(streams).length === 0) {
      logger.warn('[Recording] no enabled streams to record');
      return;
    }

    const qualitySettings: RecordingQualitySettings = {
      videoQuality: recommendedQuality?.videoQuality || DEFAULT_VIDEO_QUALITY,
      streamingQuality: STREAMING_QUALITY,
      audioQuality: recommendedQuality?.audioQuality || DEFAULT_AUDIO_QUALITY,
      noiseReduction: true,
      autoVolume: true,
    };

    try {
      await recordingOrchestrator.start({
        recordingId,
        sessionId,
        projectId: projectIdForSession,
        participantId,
        streams,
        qualitySettings,
      });
    } catch (err) {
      logger.error('[Recording] start failed', err as Error);
    }
  }, [user, projectIdForSession, isCameraOn, isMicOn, localStream, localMicStream, localScreenStream]);

  // Only people on stage are recorded (backstage guests and producers never are).
  const onStageNow = useCallback(() => {
    const id = resolveUserId(user);
    const state = stageStore.get().state;
    return Boolean(id && state && state.stage.includes(id));
  }, [user]);
  const roomRecordingRef = useRef(false);

  useEffect(() => {
    if (!socket) return;

    const onRecordingStarted = async (data: RecordingStartedPayload) => {
      roomRecordingRef.current = true;
      onRecordingStateChange(true);
      // The host already started locally in useHostSession; for the host this
      // echo is a no-op via the orchestrator guard. Guests on stage start here.
      if (role === 'host' || !onStageNow()) return;
      await startLocalRecording(data.recordingId, data.sessionId, data.recommendedQuality);
    };

    // Recovery: emitted by the backend in response to query-recording-state after
    // a (re)join. Drives local recording for ALL roles, including a rejoining host.
    const onRecordingStateSync = async (data: {
      sessionId: string;
      recordingInProgress: boolean;
      recordingId: string | null;
      recommendedQuality: { videoQuality?: string; audioQuality?: string };
    }) => {
      if (!data.recordingInProgress || !data.recordingId) return;
      roomRecordingRef.current = true;
      onRecordingStateChange(true);
      if (role !== 'host' && !onStageNow()) return;
      await startLocalRecording(data.recordingId, data.sessionId, data.recommendedQuality);
    };

    const onRecordingStopped = () => {
      roomRecordingRef.current = false;
      onRecordingStateChange(false);
      recordingOrchestrator.stop().catch((err) =>
        logger.error('[Recording] stop failed', err as Error),
      );
    };

    socket.on('recording-started', onRecordingStarted);
    socket.on('recording-state-sync', onRecordingStateSync);
    socket.on('recording-stopped', onRecordingStopped);

    return () => {
      socket.off('recording-started', onRecordingStarted);
      socket.off('recording-state-sync', onRecordingStateSync);
      socket.off('recording-stopped', onRecordingStopped);
    };
  }, [socket, role, startLocalRecording, onRecordingStateChange, onStageNow]);

  // Brought on stage while recording: start (the sync reply carries the
  // recording id). Sent backstage while recording: stop this person's track;
  // a new one starts if they come back (Riverside behaves the same way).
  useEffect(() => {
    if (!socket || role === 'host') return;
    let wasOn = onStageNow();
    return stageStore.subscribe(() => {
      const on = onStageNow();
      if (on === wasOn) return;
      wasOn = on;
      const sessionId = stageStore.get().state?.sessionId;
      if (on && roomRecordingRef.current && sessionId) socket.emit('query-recording-state', { sessionId });
      if (!on && recordingOrchestrator.isRecording()) {
        recordingOrchestrator.stop().catch((err) => logger.error('[Recording] stop on backstage failed', err as Error));
      }
    });
  }, [socket, role, onStageNow]);
}
