'use client';

import { useEffect } from 'react';
import type { Socket } from 'socket.io-client';

import { logger } from '@/lib/logger';
import { recordingOrchestrator } from '@/lib/recording/RecordingOrchestrator';
import { resolveUserId } from '@/lib/auth/user';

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
 * On the guest side, listens for the host's recording-started / recording-stopped
 * broadcasts and drives the local recording orchestrator with the participant's
 * streams. The host's own recording is started directly in useHostSession before
 * the socket emit, so this hook short-circuits for role === 'host'.
 */
export function useGuestRecordingTrigger(options: UseGuestRecordingTriggerOptions): void {
  const {
    socket, role, user, projectIdForSession,
    isCameraOn, isMicOn, localStream, localMicStream, localScreenStream,
    onRecordingStateChange,
  } = options;

  useEffect(() => {
    if (!socket) return;

    const onRecordingStarted = async (data: RecordingStartedPayload) => {
      onRecordingStateChange(true);
      if (role === 'host') return;

      const participantId = resolveUserId(user);
      if (!participantId) {
        logger.warn('[GuestRecording] no user — cannot start local recording');
        return;
      }
      if (!projectIdForSession) {
        logger.warn('[GuestRecording] no project linked to session — cannot start local recording');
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
        logger.warn('[GuestRecording] no enabled streams to record');
        return;
      }

      const qualitySettings: RecordingQualitySettings = {
        videoQuality: data.recommendedQuality?.videoQuality || DEFAULT_VIDEO_QUALITY,
        streamingQuality: STREAMING_QUALITY,
        audioQuality: data.recommendedQuality?.audioQuality || DEFAULT_AUDIO_QUALITY,
        noiseReduction: true,
        autoVolume: true,
      };

      try {
        await recordingOrchestrator.start({
          recordingId: data.recordingId,
          sessionId: data.sessionId,
          projectId: projectIdForSession,
          participantId,
          streams,
          qualitySettings,
        });
      } catch (err) {
        logger.error('[GuestRecording] start failed', err as Error);
      }
    };

    const onRecordingStopped = () => {
      onRecordingStateChange(false);
      if (role === 'host') return;
      recordingOrchestrator.stop().catch((err) =>
        logger.error('[GuestRecording] stop failed', err as Error),
      );
    };

    socket.on('recording-started', onRecordingStarted);
    socket.on('recording-stopped', onRecordingStopped);

    return () => {
      socket.off('recording-started', onRecordingStarted);
      socket.off('recording-stopped', onRecordingStopped);
    };
  }, [
    socket, role, user, projectIdForSession,
    isCameraOn, isMicOn, localStream, localMicStream, localScreenStream,
    onRecordingStateChange,
  ]);
}
