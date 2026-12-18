'use client';

import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { Socket } from 'socket.io-client';
import type { BackgroundEffect, CaptureQuality, LiveKitCallbacks, LiveKitManager, ParticipantStream } from '@/lib/streaming/LiveKitManager';
import { toBackgroundEffect } from '@/lib/video/cameraEffects';
import type { CameraLook } from '@/lib/video/cameraLook';
import { recordingOrchestrator } from '@/lib/recording/RecordingOrchestrator';
import { logger } from '@/lib/logger';
import type { KeyedStore } from '@/lib/studio/keyedStore';
import type { StudioRemoval } from '@/lib/studio/identityGuard';
import type { ConnectionMetrics, ConnectionQuality, ConnectionState, GlobalAudioSetting, StudioParticipant } from './studioTypes';

/** Pieces of ResilientStudioProvider kept apart so the provider stays short. Behaviour is unchanged from when they were inline. */

const CAPTURE: readonly CaptureQuality[] = ['480p', '720p', '1080p', '4k'];
export const asCaptureQuality = (q: string): CaptureQuality => (CAPTURE as readonly string[]).includes(q) ? (q as CaptureQuality) : '1080p';

export const defaultMetrics: ConnectionMetrics = { rtt: 0, packetLoss: 0, jitter: 0, bandwidth: 0, bitrate: 0 };

// Socket.io and LiveKit reconnect independently. The studio is only truly "connected"
// when both transports are up; "reconnecting" if either is recovering; "disconnected"
// if either is down. Deriving from both avoids one source clobbering the other's state.
export function deriveConnectionState(livekit: ConnectionState, socket: ConnectionState): ConnectionState {
  if (livekit === 'disconnected' || socket === 'disconnected') return 'disconnected';
  if (livekit === 'reconnecting' || socket === 'reconnecting') return 'reconnecting';
  if (livekit === 'connecting' || socket === 'connecting') return 'connecting';
  return 'connected';
}

type Toast = (type: 'error' | 'info', message: string) => void;

export interface ManagerDeps {
  participants: KeyedStore<StudioParticipant>;
  userInfoRef: MutableRefObject<{ userId: string } | null>;
  sessionIdRef: MutableRefObject<string | null>;
  socket: Socket | null;
  showToast: Toast;
  setLivekitState: (s: ConnectionState) => void;
  setConnectionQuality: (q: ConnectionQuality) => void;
  setLocal: (s: { camera: MediaStream | null; record: MediaStream | null; mic: MediaStream | null; screen?: MediaStream }) => void;
  setFlags: (camOn: boolean, micOn: boolean) => void;
  onScreenShareEnded: () => void;
  onDeviceLost: (source: 'camera' | 'microphone') => void;
  stopStudio: (why: StudioRemoval) => void;
}

// Participants map is keyed by userId (= LiveKit identity, passed in by us).
// Socket events also key by userId so the two sources merge cleanly.
function upsert(store: KeyedStore<StudioParticipant>, p: ParticipantStream): void {
  store.update((prev) => {
    const next = new Map(prev);
    const key = p.identity;
    const existing = next.get(key);
    next.set(key, {
      socketId: existing?.socketId ?? '',
      userId: p.identity,
      userName: p.name || existing?.userName || p.identity,
      role: p.role || existing?.role || 'guest',
      photo: p.photo,
      stream: p.cameraStream,
      screenStream: p.screenStream,
      extraScreens: p.extraScreens,
      mediaStream: p.audioStream,
      isCameraOn: p.isCameraEnabled,
      isMicOn: p.isMicEnabled,
      hasRaisedHand: existing?.hasRaisedHand ?? false,
      isScreenSharing: !!p.screenStream || p.extraScreens.length > 0,
      connectionState: 'connected',
    });
    return next;
  });
}

function normalizeQuality(quality: string): ConnectionQuality {
  return quality === 'excellent' || quality === 'good' ? quality : quality === 'poor' ? 'poor' : 'fair';
}

function toastMediaError(err: unknown, showToast: Toast): void {
  logger.error('[ResilientStudio] LiveKit error', err);
  // Surface common media-permission errors to the user. Anything else stays
  // a log entry — too noisy to toast every transient LiveKit hiccup.
  const name = (err as Error & { name?: string }).name;
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    showToast('error', 'Camera/microphone access was blocked. Check your browser site permissions and refresh.');
  } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    showToast('error', 'No camera or microphone found. Connect a device and refresh.');
  } else if (name === 'NotReadableError' || name === 'TrackStartError') {
    showToast('error', 'Camera or microphone is in use by another app. Close it and try again.');
  }
}

/** What LiveKitManager calls back into the studio: participants into the store, local streams and flags into state. */
export function managerCallbacks(d: ManagerDeps): LiveKitCallbacks {
  return {
    onParticipantJoined: (p) => upsert(d.participants, p),
    onParticipantUpdated: (p) => upsert(d.participants, p),
    onParticipantLeft: (participantId) => {
      d.participants.update((prev) => {
        if (!prev.has(participantId)) return prev;
        const next = new Map(prev);
        next.delete(participantId);
        return next;
      });
    },
    onLocalStreamsReady: (streams) => {
      // camera stream now includes the mic track (LiveKitManager publishes mic first
      // then builds the camera stream with both). Audio is always exposed separately.
      d.setLocal({ camera: streams.camera || streams.audio || null, record: streams.cameraRecord || null, mic: streams.audio || null, screen: streams.screen || undefined });
      // A recording in progress resumes on republished tracks (reconnect,
      // device switch, camera toggled) in a new segment instead of being
      // cut short. No-op when idle or when the tracks did not change. (S-1)
      recordingOrchestrator.updateStreams({
        camera: streams.cameraRecord || streams.camera || undefined,
        audio: streams.audio || undefined,
        screen: streams.screen || undefined,
      });
      // Derive flags from actual published tracks so they survive reconnect, toggle,
      // and join-with-tracks-off correctly. A muted mic keeps its (disabled) track,
      // so the stream existing does not mean the mic is on.
      d.setFlags(!!streams.camera, !!streams.audio && streams.audio.getAudioTracks().some((t) => t.enabled && t.readyState === 'live'));
    },
    onConnectionStateChanged: (state) => {
      if (state === 'connected') d.setLivekitState('connected');
      else if (state === 'connecting') d.setLivekitState('connecting');
      else if (state === 'reconnecting') d.setLivekitState('reconnecting');
      else d.setLivekitState('disconnected');
    },
    onConnectionQualityChanged: (pid, quality) => {
      const normalized = normalizeQuality(quality);
      // Only OUR quality is the room-level indicator. Attributing every
      // participant's quality to the room (the previous behaviour, which
      // dropped the id) made one guest's poor link read as the host's own.
      if (pid === d.userInfoRef.current?.userId) { d.setConnectionQuality(normalized); return; }
      d.participants.update((prev) => {
        const existing = prev.get(pid);
        if (!existing || existing.connectionQuality === normalized) return prev;
        const next = new Map(prev);
        next.set(pid, { ...existing, connectionQuality: normalized });
        return next;
      });
    },
    onError: (err) => toastMediaError(err, d.showToast),
    onLocalScreenShareEnded: () => {
      d.onScreenShareEnded();
      d.socket?.emit('screen-share-stopped', { sessionId: d.sessionIdRef.current });
    },
    onLocalTrackEnded: (source) => d.onDeviceLost(source),
    onEffectFallback: (message) => d.showToast('info', message),
    onReplaced: () => d.stopStudio('replaced'),
    onIdentityChanged: () => d.stopStudio('identity-changed'),
  };
}

/**
 * A manager's callbacks that go quiet once a newer manager has taken over this tab. A join that ran
 * past its time limit (hooks/useHostSession.ts) kept connecting in the background; the next join used
 * the same LiveKit identity, LiveKit dropped the older connection with DUPLICATE_IDENTITY, and that old
 * manager stopped the whole tab ("You opened the studio in another window") although the window was this one.
 */
export function whileCurrent(cb: LiveKitCallbacks, current: () => boolean): LiveKitCallbacks {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(cb)) {
    out[key] = typeof value === 'function' ? (...args: unknown[]) => (current() ? (value as (...a: unknown[]) => unknown)(...args) : undefined) : value;
  }
  return out as unknown as LiveKitCallbacks;
}

/** Per-source volume and mute (into the audio store) and the in-session media audio stream. */
export function useStudioAudio(audio: KeyedStore<GlobalAudioSetting>) {
  const [audioStream, setAudioStream] = useState<MediaStream | null>(null);
  const streamRef = useRef(audioStream);
  streamRef.current = audioStream;

  const patch = useCallback((sourceId: string, change: (s: GlobalAudioSetting) => GlobalAudioSetting) => {
    audio.update((prev) => {
      const next = new Map(prev);
      next.set(sourceId, change(next.get(sourceId) || { volume: 100, muted: false }));
      return next;
    });
  }, [audio]);
  const updateParticipantVolume = useCallback((sourceId: string, volume: number) => patch(sourceId, (s) => ({ ...s, volume })), [patch]);
  const toggleParticipantMute = useCallback((sourceId: string) => patch(sourceId, (s) => ({ ...s, muted: !s.muted })), [patch]);

  const startMediaAudioStream = useCallback(async (audioElement: HTMLAudioElement) => {
    try {
      const captureable = audioElement as unknown as HTMLMediaElementWithCapture;
      if (!captureable.captureStream) return;
      setAudioStream(captureable.captureStream());
    } catch (err) {
      logger.error('[ResilientStudio] Media audio stream failed:', err);
    }
  }, []);

  const stopMediaAudioStream = useCallback(() => {
    const s = streamRef.current;
    if (s) {
      s.getTracks().forEach((t) => t.stop());
      setAudioStream(null);
    }
  }, []);

  return { audioStream, updateParticipantVolume, toggleParticipantMute, startMediaAudioStream, stopMediaAudioStream };
}

/** Calls straight into the running LiveKitManager, and keeps its effect and "record original" in sync with settings. */
export function useManagerControls(managerRef: MutableRefObject<LiveKitManager | null>, videoEffect: Parameters<typeof toBackgroundEffect>[0], recordOriginal: boolean, cameraLook: CameraLook) {
  const setBackgroundEffect = useCallback(async (effect: BackgroundEffect) => {
    const manager = managerRef.current;
    if (!manager) {
      logger.warn('[ResilientStudio] setBackgroundEffect called before LiveKit connected');
      return;
    }
    try {
      await manager.setBackgroundEffect(effect);
    } catch (err) {
      logger.error('[ResilientStudio] setBackgroundEffect failed', err as Error);
      throw err;
    }
  }, [managerRef]);

  // Keep the live LiveKit track in sync with the user's saved background effect.
  // Picks up mid-call changes from any UI that writes to MediaSettings.videoEffect.
  useEffect(() => {
    const manager = managerRef.current;
    if (!manager) return;
    manager.setBackgroundEffect(toBackgroundEffect(videoEffect)).catch((err) =>
      logger.error('[ResilientStudio] mid-call effect sync failed', err as Error),
    );
  }, [videoEffect, managerRef]);

  // Colour, look and touch up follow Settings the same way, on the same track.
  useEffect(() => {
    managerRef.current?.setCameraLook(cameraLook).catch((err) => logger.error('[ResilientStudio] camera look sync failed', err as Error));
  }, [cameraLook, managerRef]);

  useEffect(() => { managerRef.current?.setRecordOriginal(recordOriginal); }, [recordOriginal, managerRef]);

  const getRoom = useCallback(() => managerRef.current?.getRoom() ?? null, [managerRef]);
  const watchSceneSources = useCallback((identity: string | null) => managerRef.current?.setSceneSourceFeed(identity), [managerRef]);
  const setCaptureQuality = useCallback(async (quality: string, fps?: number) => {
    await managerRef.current?.setCaptureQuality(asCaptureQuality(quality), fps === undefined ? undefined : fps === 60 ? 60 : 30);
  }, [managerRef]);
  return { setBackgroundEffect, getRoom, watchSceneSources, setCaptureQuality };
}
