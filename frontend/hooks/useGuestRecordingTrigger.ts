'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';

import { logger } from '@/lib/logger';
import { recordingOrchestrator } from '@/lib/recording/RecordingOrchestrator';
import { resolveUserId } from '@/lib/auth/user';
import { stageStore } from '@/lib/studio/stageStore';
import { recordingModeStore } from '@/lib/studio/recordingModeStore';
import { pickTakeStreams } from '@/lib/recording/takeStreams';
import { skippedOf } from '@/lib/recording/recordSelection';
import { musicStream } from '@/lib/audio/musicBus';

import type { RecordingQualitySettings } from '@/types/recording';
import { takeOriginFrom } from '@/lib/recording/takeOrigin';
import { lateStart } from '@/lib/studio/takeControlStore';
import { takeStartDecision } from '@/lib/recording/takeTrigger';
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
  /** Second and third screens shared at once, each recorded as its own stream (screen2, screen3). */
  localExtraScreens?: MediaStream[];
  onRecordingStateChange: (isRecording: boolean) => void;
  /** This browser's own recorder started or stopped (the host's REC state follows it, not only the room's). */
  onLocalRecorderChange?: (recording: boolean) => void;
}

const DEFAULT_VIDEO_QUALITY = '1080p';
const DEFAULT_AUDIO_QUALITY = 'high';
const STREAMING_QUALITY = '720p';
/**
 * After a refresh or a late join the "take is running" reply usually arrives
 * before this person's camera is published. Starting then records only the
 * mic for the whole take, so wait for the camera up to this long (someone with
 * their camera off starts with the mic once it runs out).
 */
const MEDIA_WAIT_MS = 4000;

interface PendingStart {
  recordingId: string;
  sessionId: string;
  quality?: { videoQuality?: string; audioQuality?: string };
  origin?: number;
  since: number;
}

/**
 * Drives the local recording orchestrator from server signals:
 *  - `recording-started` broadcast when the host starts recording, and
 *  - `recording-state-sync` recovery response after a (re)join while recording
 *    is already active (emitted in response to `query-recording-state`).
 *
 * Whoever starts the take (host or producer), everyone on stage records,
 * the host included (lib/recording/takeTrigger.ts). A host who pressed Record
 * starts under the id the server answered (lib/recording/requestTake.ts),
 * which reaches it before this broadcast, so the echo is a no-op; a producer's
 * take starts the host's recorder here. The same guard makes reconnect/late-join
 * idempotent.
 */
export function useGuestRecordingTrigger(options: UseGuestRecordingTriggerOptions): void {
  const {
    socket, role, user, projectIdForSession,
    isCameraOn, isMicOn, localStream, localMicStream, localScreenStream, localExtraScreens,
    onRecordingStateChange, onLocalRecorderChange,
  } = options;
  const localChange = useRef(onLocalRecorderChange);
  localChange.current = onLocalRecorderChange;

  // Start (or resume) local recording from a recording-start/sync payload.
  // Idempotent: skips if already recording the same recordingId.
  const startLocalRecording = useCallback(async (
    recordingId: string,
    sessionId: string,
    recommendedQuality?: { videoQuality?: string; audioQuality?: string },
    takeOrigin?: number,
  ): Promise<boolean> => {
    // The take being recorded now (earlier takes may still be uploading or recovering; they never block a new one).
    const capturing = recordingOrchestrator.getRecordingTakeId();
    if (capturing) {
      if (capturing === recordingId) {
        // Already recording this exact recording — don't restart and lose the segment.
        localChange.current?.(true);
        return true;
      }
      logger.warn('[Recording] sync for a different recordingId while active — ignoring to avoid restart', {
        active: capturing, incoming: recordingId,
      });
      return true;
    }

    const participantId = resolveUserId(user);
    if (!participantId) {
      logger.warn('[Recording] no user — cannot start local recording');
      return false;
    }
    if (!projectIdForSession) {
      logger.warn('[Recording] no project linked to session — cannot start local recording');
      return false;
    }

    // The take's mode was put in the store from the same server message that started this (see below).
    const streams = pickTakeStreams(
      // The host (a rejoin, or a take a producer started) also records Cue's music on its own track.
      { isCameraOn, isMicOn, localStream, localMicStream, localScreenStream, localExtraScreens, music: role === 'host' ? musicStream() : null },
      // What the host left out of this person's tracks (lib/recording/recordSelection.ts), fixed for the take.
      { audioOnly: recordingModeStore.get().audioOnly, withScreen: true, skip: skippedOf(stageStore.get().state?.recordSkip, participantId) },
    );

    if (Object.keys(streams).length === 0) {
      logger.warn('[Recording] no enabled streams to record');
      return false;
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
        takeOrigin,
        // Joining a take that was paused (or is paused now): its timeline leaves those stretches out.
        ...lateStart(takeOrigin),
      });
      localChange.current?.(recordingOrchestrator.getRecordingTakeId() === recordingId);
      return true;
    } catch (err) {
      logger.error('[Recording] start failed', err as Error);
      localChange.current?.(false);
      return true;
    }
  }, [user, role, projectIdForSession, isCameraOn, isMicOn, localStream, localMicStream, localScreenStream, localExtraScreens]);

  // Only people on stage are recorded (backstage guests and producers never are).
  const onStageNow = useCallback(() => {
    const id = resolveUserId(user);
    const state = stageStore.get().state;
    return Boolean(id && state && state.stage.includes(id));
  }, [user]);
  const roomRecordingRef = useRef(false);
  const pendingRef = useRef<PendingStart | null>(null);
  const [pendingTick, setPendingTick] = useState(0);

  // A resumed or late start waits for the camera (MEDIA_WAIT_MS), then records what there is.
  // Stays pending while nothing can be recorded yet, so it starts as soon as media arrives.
  useEffect(() => {
    const p = pendingRef.current;
    if (!p) return;
    // An audio-only take waits for the mic instead: the camera is not part of it.
    const wanted = recordingModeStore.get().audioOnly ? localMicStream?.getAudioTracks() : localStream?.getVideoTracks();
    const mediaLive = !!wanted?.some((t) => t.readyState === 'live' && (t.enabled || t.kind === 'audio'));
    if (!mediaLive && Date.now() - p.since < MEDIA_WAIT_MS) return;
    void startLocalRecording(p.recordingId, p.sessionId, p.quality, p.origin).then((started) => {
      if (started && pendingRef.current === p) pendingRef.current = null;
    });
  }, [pendingTick, localStream, localMicStream, isCameraOn, isMicOn, startLocalRecording]);

  useEffect(() => {
    if (!socket) return;

    const onRecordingStarted = async (data: RecordingStartedPayload) => {
      roomRecordingRef.current = true;
      onRecordingStateChange(true);
      if (typeof data.audioOnly === 'boolean') recordingModeStore.set(data.audioOnly);
      const decision = takeStartDecision({ role, onStage: onStageNow(), recordingTakeId: recordingOrchestrator.getRecordingTakeId(), takeId: data.recordingId, guestLocal: data.guestLocal });
      if (decision === 'already-recording') localChange.current?.(true);
      if (decision !== 'start') return;
      // Placed on the take's start, not on when the message got here: the server may take seconds to pass the start on,
      // and a track that began that much late would play out of sync with the host's.
      const origin = takeOriginFrom({ recordingStartTime: data.recordingStartTime, participantJoinTime: data.serverNow });
      await startLocalRecording(data.recordingId, data.sessionId, data.recommendedQuality, origin);
    };

    // Recovery: emitted by the backend in response to query-recording-state after
    // a (re)join. Drives local recording for ALL roles, including a rejoining host.
    const onRecordingStateSync = async (data: {
      sessionId: string;
      recordingInProgress: boolean;
      recordingId: string | null;
      recommendedQuality: { videoQuality?: string; audioQuality?: string };
      recordingStartTime?: number | null;
      participantJoinTime?: number;
      audioOnly?: boolean;
      guestLocal?: boolean;
    }) => {
      if (typeof data.audioOnly === 'boolean') recordingModeStore.set(data.audioOnly);
      // Now that the room said which take is running, anything else left in the crash journal can be recovered.
      const me = resolveUserId(user);
      if (me) {
        void recordingOrchestrator.recoverAbandoned(me, data.recordingInProgress ? data.recordingId : null, {
          videoQuality: DEFAULT_VIDEO_QUALITY, streamingQuality: STREAMING_QUALITY, audioQuality: DEFAULT_AUDIO_QUALITY, noiseReduction: true, autoVolume: true,
        }).catch((err) => logger.error('[Recording] crash recovery failed', err as Error));
      }
      if (!data.recordingInProgress || !data.recordingId) return;
      roomRecordingRef.current = true;
      onRecordingStateChange(true);
      if (takeStartDecision({ role, onStage: onStageNow(), recordingTakeId: recordingOrchestrator.getRecordingTakeId(), takeId: data.recordingId, guestLocal: data.guestLocal }) !== 'start') return;
      pendingRef.current = { recordingId: data.recordingId, sessionId: data.sessionId, quality: data.recommendedQuality, origin: takeOriginFrom(data), since: Date.now() };
      setPendingTick((t) => t + 1);
      setTimeout(() => setPendingTick((t) => t + 1), MEDIA_WAIT_MS + 50);
    };

    const onRecordingStopped = () => {
      roomRecordingRef.current = false;
      pendingRef.current = null;
      onRecordingStateChange(false);
      localChange.current?.(false);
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
  }, [socket, role, user, startLocalRecording, onRecordingStateChange, onStageNow]);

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
      if (!on && recordingOrchestrator.getRecordingTakeId()) {
        localChange.current?.(false);
        recordingOrchestrator.stop().catch((err) => logger.error('[Recording] stop on backstage failed', err as Error));
      }
    });
  }, [socket, role, onStageNow]);
}
