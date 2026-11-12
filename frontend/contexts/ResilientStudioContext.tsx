'use client';

// Studio session context backed by LiveKitManager. Owns participant state,
// local/remote streams, and triggers per-participant recording on host signal.

import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useRef,
  useEffect,
  ReactNode,
} from 'react';
import { useSocket } from '@/contexts/SocketContext';
import { useMediaSettings } from '@/contexts/MediaSettingsContext';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { useSession } from '@/contexts/SessionContext';
import { useToast } from '@/contexts/ToastContext';
import { useStudioParticipantSync } from '@/hooks/useStudioParticipantSync';
import { useGuestRecordingTrigger } from '@/hooks/useGuestRecordingTrigger';
import type { Room } from 'livekit-client';
import { LiveKitManager, type ParticipantStream, type BackgroundEffect } from '@/lib/streaming/LiveKitManager';
import { recordingOrchestrator } from '@/lib/recording/RecordingOrchestrator';
import { logger } from '@/lib/logger';
import { stageStore } from '@/lib/studio/stageStore';
import { useStageRouting } from '@/hooks/useStageRouting';

export type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';
export type ConnectionQuality = 'excellent' | 'good' | 'fair' | 'poor' | 'disconnected';

export interface ConnectionMetrics {
  rtt: number;
  packetLoss: number;
  jitter: number;
  bandwidth: number;
  bitrate: number;
}

export interface StudioParticipant {
  socketId: string;
  userId: string;
  userName: string;
  role: 'host' | 'producer' | 'guest';
  stream: MediaStream | null;
  screenStream: MediaStream | null;
  mediaStream?: MediaStream | null;
  isCameraOn: boolean;
  isMicOn: boolean;
  hasRaisedHand: boolean;
  isScreenSharing: boolean;
  connectionState: string;
  reconnectingSince?: number;
  connectionQuality?: ConnectionQuality;
}

export interface GlobalAudioSetting {
  volume: number;
  muted: boolean;
}

interface ResilientStudioContextValue {
  sessionId: string | null;
  /** The live LiveKit room, for publishing scene sources (webcams, screens, extra mics). */
  getRoom: () => Room | null;
  role: 'host' | 'producer' | 'guest';

  localStream: MediaStream | null;
  localMicStream: MediaStream | null;
  localScreenStream: MediaStream | null;
  screenStream: MediaStream | null;
  audioStream: MediaStream | null;

  participants: Map<string, StudioParticipant>;
  isCameraOn: boolean;
  isMicOn: boolean;
  hasRaisedHand: boolean;
  isScreenSharing: boolean;
  isRecording: boolean;

  connectionState: ConnectionState;
  connectionQuality: ConnectionQuality;
  connectionMetrics: ConnectionMetrics;
  isReconnecting: boolean;
  isAutoRejoining: boolean;
  reconnectAttempt: number;
  maxRetries: number;

  // Audio settings (per-source volume/mute map)
  globalAudioSettings: Map<string, GlobalAudioSetting>;

  // Session lifecycle
  joinSession: (
    sessionId: string,
    userId: string,
    userName: string,
    role: 'host' | 'producer' | 'guest',
    config?: { isCameraOn?: boolean; isMicOn?: boolean }
  ) => Promise<void>;
  leaveSession: () => void;

  toggleCamera: () => void;
  toggleMic: () => void;
  toggleRaiseHand: () => void;
  sendReaction: (emoji: string) => void;
  startScreenShare: () => Promise<void>;
  stopScreenShare: () => void;

  updateParticipantVolume: (sourceId: string, volume: number) => void;
  toggleParticipantMute: (sourceId: string) => void;

  // Media audio (music/SFX playback in session)
  startMediaAudioStream: (audioElement: HTMLAudioElement) => Promise<void>;
  stopMediaAudioStream: () => void;

  // Background processor (blur or virtual background applied to camera track at the source)
  setBackgroundEffect: (effect: BackgroundEffect) => Promise<void>;
}

const defaultMetrics: ConnectionMetrics = { rtt: 0, packetLoss: 0, jitter: 0, bandwidth: 0, bitrate: 0 };

// Socket.io and LiveKit reconnect independently. The studio is only truly "connected"
// when both transports are up; "reconnecting" if either is recovering; "disconnected"
// if either is down. Deriving from both avoids one source clobbering the other's state.
function deriveConnectionState(
  livekit: ConnectionState,
  socket: ConnectionState,
): ConnectionState {
  if (livekit === 'disconnected' || socket === 'disconnected') return 'disconnected';
  if (livekit === 'reconnecting' || socket === 'reconnecting') return 'reconnecting';
  if (livekit === 'connecting' || socket === 'connecting') return 'connecting';
  return 'connected';
}

const ResilientStudioContext = createContext<ResilientStudioContextValue | null>(null);

export function useResilientStudio(): ResilientStudioContextValue {
  const ctx = useContext(ResilientStudioContext);
  if (!ctx) throw new Error('useResilientStudio must be used within ResilientStudioProvider');
  return ctx;
}

// Convert the MediaSettings.videoEffect shape (UI-facing) into the LiveKitManager
// BackgroundEffect shape (track-processor-facing).
function mediaSettingsToEffect(
  saved: import('@/types/media').VideoEffect | null | undefined,
): BackgroundEffect {
  if (!saved) return { type: 'none' };
  if (saved.type === 'blur') {
    const radius = Number(saved.value);
    if (!Number.isFinite(radius) || radius <= 0) return { type: 'none' };
    return { type: 'blur', radius };
  }
  if (saved.type === 'background' && saved.value) {
    return { type: 'virtual', imageUrl: saved.value };
  }
  if (saved.type === 'chroma') {
    return { type: 'chroma', chroma: saved.chroma };
  }
  return { type: 'none' };
}

interface ProviderProps {
  children: ReactNode;
}

export function ResilientStudioProvider({ children }: ProviderProps) {
  const { socket, isConnected } = useSocket();
  const { settings: mediaSettings } = useMediaSettings();
  const { user } = useUserProfile();
  const { projectIdForSession } = useSession();
  const { showToast } = useToast();

  const [sessionId, setSessionId] = useState<string | null>(null);
  const [role, setRole] = useState<'host' | 'producer' | 'guest'>('guest');

  // Streams. localStream = camera+mic preview if camera on, else mic-only preview.
  // localMicStream = audio-only stream, always set when mic is published. Used for
  // recording audio-only when camera is off.
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [localMicStream, setLocalMicStream] = useState<MediaStream | null>(null);
  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(null);
  const [audioStream, setAudioStream] = useState<MediaStream | null>(null);

  const [participants, setParticipants] = useState<Map<string, StudioParticipant>>(new Map());
  const [isCameraOn, setIsCameraOn] = useState(true);
  const [isMicOn, setIsMicOn] = useState(true);
  const [hasRaisedHand, setHasRaisedHand] = useState(false);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [isRecording, setIsRecording] = useState(false);

  const [livekitState, setLivekitState] = useState<ConnectionState>('disconnected');
  const [socketState, setSocketState] = useState<ConnectionState>('connected');
  const connectionState = deriveConnectionState(livekitState, socketState);
  const [connectionQuality, setConnectionQuality] = useState<ConnectionQuality>('good');
  const isReconnectingDerived = connectionState === 'reconnecting' || connectionState === 'disconnected';
  const [connectionMetrics] = useState<ConnectionMetrics>(defaultMetrics);
  const [isAutoRejoining] = useState(false);
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const maxRetries = 10;

  const [globalAudioSettings, setGlobalAudioSettings] = useState<Map<string, GlobalAudioSetting>>(new Map());

  const studioManagerRef = useRef<LiveKitManager | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const userInfoRef = useRef<{ userId: string; userName: string; role: 'host' | 'producer' | 'guest' } | null>(null);

  // LiveKit handles getUserMedia internally — local streams arrive via onLocalStreamsReady.

  const joinSession = useCallback(async (
    sid: string,
    userId: string,
    userName: string,
    userRole: 'host' | 'producer' | 'guest',
    config?: { isCameraOn?: boolean; isMicOn?: boolean }
  ) => {
    if (!socket || !isConnected) {
      logger.error('[ResilientStudio] Cannot join — socket not connected');
      return;
    }

    logger.info('[ResilientStudio] Joining session', { sid, userId, userName, userRole });

    sessionIdRef.current = sid;
    userInfoRef.current = { userId, userName, role: userRole };
    setSessionId(sid);
    setRole(userRole);
    setLivekitState('connecting');

    const camOn = config?.isCameraOn ?? true;
    const micOn = config?.isMicOn ?? true;

    try {
      // Participants map is keyed by userId (= LiveKit identity, passed in by us).
      // Socket events also key by userId so the two sources merge cleanly.
      const upsertParticipant = (p: ParticipantStream) => {
        setParticipants((prev) => {
          const next = new Map(prev);
          const key = p.identity;
          const existing = next.get(key);
          next.set(key, {
            socketId: existing?.socketId ?? '',
            userId: p.identity,
            userName: p.name || existing?.userName || p.identity,
            role: p.role || existing?.role || 'guest',
            stream: p.cameraStream,
            screenStream: p.screenStream,
            mediaStream: p.audioStream,
            isCameraOn: p.isCameraEnabled,
            isMicOn: p.isMicEnabled,
            hasRaisedHand: existing?.hasRaisedHand ?? false,
            isScreenSharing: !!p.screenStream,
            connectionState: 'connected',
          });
          return next;
        });
      };

      const manager = new LiveKitManager({
        onParticipantJoined: upsertParticipant,
        onParticipantUpdated: upsertParticipant,
        onParticipantLeft: (participantId) => {
          setParticipants((prev) => {
            const next = new Map(prev);
            next.delete(participantId);
            return next;
          });
        },
        onLocalStreamsReady: (streams) => {
          // camera stream now includes the mic track (LiveKitManager publishes mic first
          // then builds the camera stream with both). Audio is always exposed separately.
          setLocalStream(streams.camera || streams.audio || null);
          setLocalMicStream(streams.audio || null);
          if (streams.screen) setLocalScreenStream(streams.screen);
          // A recording in progress resumes on republished tracks (reconnect,
          // device switch, camera toggled) in a new segment instead of being
          // cut short. No-op when idle or when the tracks did not change. (S-1)
          recordingOrchestrator.updateStreams({
            camera: streams.camera || undefined,
            audio: streams.audio || undefined,
            screen: streams.screen || undefined,
          });
          // Derive flags from actual published tracks so they survive reconnect, toggle,
          // and join-with-tracks-off correctly.
          setIsCameraOn(!!streams.camera);
          // A muted mic keeps its (disabled) track, so the stream existing does not mean the mic is on.
          setIsMicOn(!!streams.audio && streams.audio.getAudioTracks().some((t) => t.enabled && t.readyState === 'live'));
        },
        onConnectionStateChanged: (state) => {
          if (state === 'connected') setLivekitState('connected');
          else if (state === 'connecting') setLivekitState('connecting');
          else if (state === 'reconnecting') setLivekitState('reconnecting');
          else setLivekitState('disconnected');
        },
        onConnectionQualityChanged: (pid, quality) => {
          const normalized: ConnectionQuality =
            quality === 'excellent' || quality === 'good' ? quality
            : quality === 'poor' ? 'poor'
            : 'fair';

          // Only OUR quality is the room-level indicator. Attributing every
          // participant's quality to the room (the previous behaviour, which
          // dropped the id) made one guest's poor link read as the host's own.
          if (pid === userInfoRef.current?.userId) {
            setConnectionQuality(normalized);
            return;
          }

          setParticipants((prev) => {
            const existing = prev.get(pid);
            if (!existing || existing.connectionQuality === normalized) return prev;
            const next = new Map(prev);
            next.set(pid, { ...existing, connectionQuality: normalized });
            return next;
          });
        },
        onError: (err) => {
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
        },
        onLocalScreenShareEnded: () => {
          setLocalScreenStream(null);
          setIsScreenSharing(false);
          socket?.emit('screen-share-stopped', { sessionId: sessionIdRef.current });
        },
        onLocalTrackEnded: (source) => {
          if (source === 'camera') {
            setIsCameraOn(false);
            socket?.emit('camera-state-changed', { sessionId: sessionIdRef.current, isCameraOn: false });
            showToast('error', 'Camera access was lost. Re-enable it from the toolbar or check browser permissions.');
          } else {
            setIsMicOn(false);
            socket?.emit('mic-state-changed', { sessionId: sessionIdRef.current, isMicOn: false });
            showToast('error', 'Microphone access was lost. Re-enable it from the toolbar or check browser permissions.');
          }
        },
      });

      await manager.join({
        roomName: sid,
        identity: userId,
        participantName: userName,
        enableCamera: camOn,
        enableMicrophone: micOn,
      });

      studioManagerRef.current = manager;

      // Register in the session's socket room. This is what lets the server
      // accept the host's Record and tell everyone else recording started.
      socket.emit('join-studio', { studioId: sid, userName, isCameraOn: camOn, isMicOn: micOn });

      // Recovery: if recording is already active for this session (we're rejoining
      // after a refresh, or joining late), ask the server for the current state.
      // useGuestRecordingTrigger handles the `recording-state-sync` response and
      // resumes local recording (idempotent — won't restart an in-progress one).
      socket.emit('query-recording-state', { sessionId: sid });

      // Apply the user's saved background effect to the published camera track.
      // (A useEffect below keeps the track in sync if the user changes the effect mid-call.)
      const savedEffect = mediaSettingsToEffect(mediaSettings.videoEffect);
      if (savedEffect.type !== 'none') {
        await manager.setBackgroundEffect(savedEffect).catch((err) =>
          logger.error('[ResilientStudio] applying saved background effect failed', err as Error),
        );
      }
    } catch (err) {
      logger.error('[ResilientStudio] Failed to initialise LiveKit:', err);
      setLivekitState('disconnected');
    }
  }, [socket, isConnected, showToast, mediaSettings.videoEffect]);

  const leaveSession = useCallback(() => {
    if (sessionIdRef.current) socket?.emit('leave-studio', sessionIdRef.current);
    stageStore.reset();
    const manager = studioManagerRef.current;
    if (manager) {
      manager.leave().catch((err) => logger.error('[ResilientStudio] LiveKit leave failed', err));
      studioManagerRef.current = null;
    }
    setLocalStream(null);
    setLocalMicStream(null);
    setLocalScreenStream(null);
    setParticipants(new Map());
    setSessionId(null);
    setLivekitState('disconnected');
    setIsScreenSharing(false);
  }, [socket]);

  useStudioParticipantSync({ socket, setParticipants });

  const stageError = useCallback((message: string) => showToast('error', message), [showToast]);
  // Re-applied on every stage-state, which the server sends right after join-studio.
  useStageRouting({
    socket, managerRef: studioManagerRef, myIdRef: userInfoRef, sessionIdRef, onError: stageError,
  });

  useGuestRecordingTrigger({
    socket,
    role,
    user,
    projectIdForSession,
    isCameraOn,
    isMicOn,
    localStream,
    localMicStream,
    localScreenStream,
    onRecordingStateChange: setIsRecording,
  });

  useEffect(() => {
    if (!socket) return;

    const onReconnecting = (attempt: number) => {
      setReconnectAttempt(attempt);
      setSocketState('reconnecting');
      setConnectionQuality('disconnected');
    };

    const onReconnect = () => {
      setReconnectAttempt(0);
      setSocketState('connected');
      setConnectionQuality('good');
      // Re-sync recording state after a socket drop: if recording is still active
      // server-side, resume it (the trigger guards against restarting one already running).
      if (sessionIdRef.current) {
        socket.emit('join-studio', { studioId: sessionIdRef.current, userName: userInfoRef.current?.userName ?? '' });
        socket.emit('query-recording-state', { sessionId: sessionIdRef.current });
      }
    };

    const onDisconnect = () => {
      setSocketState('disconnected');
      setConnectionQuality('disconnected');
    };

    socket.on('reconnect_attempt', onReconnecting);
    socket.on('reconnect', onReconnect);
    socket.on('disconnect', onDisconnect);

    return () => {
      socket.off('reconnect_attempt', onReconnecting);
      socket.off('reconnect', onReconnect);
      socket.off('disconnect', onDisconnect);
    };
  }, [socket]);

  const toggleCamera = useCallback(() => {
    const manager = studioManagerRef.current;
    if (!manager) return;
    const next = !isCameraOn;
    manager.toggleCamera(next).catch((err) => logger.error('[ResilientStudio] toggleCamera failed', err));
    setIsCameraOn(next);
    socket?.emit('camera-state-changed', { sessionId: sessionIdRef.current, isCameraOn: next });
  }, [isCameraOn, socket]);

  const toggleMic = useCallback(() => {
    const manager = studioManagerRef.current;
    if (!manager) return;
    const next = !isMicOn;
    manager.toggleMicrophone(next).catch((err) => logger.error('[ResilientStudio] toggleMic failed', err));
    setIsMicOn(next);
    socket?.emit('mic-state-changed', { sessionId: sessionIdRef.current, isMicOn: next });
  }, [isMicOn, socket]);

  const toggleRaiseHand = useCallback(() => {
    setHasRaisedHand(prev => {
      const next = !prev;
      socket?.emit('raise-hand-changed', { sessionId: sessionIdRef.current, hasRaisedHand: next });
      return next;
    });
  }, [socket]);

  const sendReaction = useCallback((emoji: string) => {
    socket?.emit('send-reaction', { sessionId: sessionIdRef.current, emoji });
  }, [socket]);

  const startScreenShare = useCallback(async () => {
    const manager = studioManagerRef.current;
    if (!manager) return;
    try {
      await manager.publishScreen();
      setIsScreenSharing(true);
      socket?.emit('screen-share-started', { sessionId: sessionIdRef.current });
    } catch (err) {
      logger.error('[ResilientStudio] Screen share failed:', err);
    }
  }, [socket]);

  const stopScreenShare = useCallback(() => {
    const manager = studioManagerRef.current;
    if (manager) {
      manager.unpublishScreen().catch((err) => logger.error('[ResilientStudio] unpublishScreen failed', err));
    }
    setLocalScreenStream(null);
    setIsScreenSharing(false);
    socket?.emit('screen-share-stopped', { sessionId: sessionIdRef.current });
  }, [socket]);

  const updateParticipantVolume = useCallback((sourceId: string, volume: number) => {
    setGlobalAudioSettings(prev => {
      const next = new Map(prev);
      const existing = next.get(sourceId) || { volume: 100, muted: false };
      next.set(sourceId, { ...existing, volume });
      return next;
    });
  }, []);

  const toggleParticipantMute = useCallback((sourceId: string) => {
    setGlobalAudioSettings(prev => {
      const next = new Map(prev);
      const existing = next.get(sourceId) || { volume: 100, muted: false };
      next.set(sourceId, { ...existing, muted: !existing.muted });
      return next;
    });
  }, []);

  const startMediaAudioStream = useCallback(async (audioElement: HTMLAudioElement) => {
    try {
      const captureable = audioElement as unknown as HTMLMediaElementWithCapture;
      if (!captureable.captureStream) return;
      const captured = captureable.captureStream();
      setAudioStream(captured);
    } catch (err) {
      logger.error('[ResilientStudio] Media audio stream failed:', err);
    }
  }, []);

  const stopMediaAudioStream = useCallback(() => {
    if (audioStream) {
      audioStream.getTracks().forEach(t => t.stop());
      setAudioStream(null);
    }
  }, [audioStream]);

  const setBackgroundEffect = useCallback(async (effect: BackgroundEffect) => {
    const manager = studioManagerRef.current;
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
  }, []);

  // Keep the live LiveKit track in sync with the user's saved background effect.
  // Picks up mid-call changes from any UI that writes to MediaSettings.videoEffect.
  useEffect(() => {
    const manager = studioManagerRef.current;
    if (!manager) return;
    const effect = mediaSettingsToEffect(mediaSettings.videoEffect);
    manager.setBackgroundEffect(effect).catch((err) =>
      logger.error('[ResilientStudio] mid-call effect sync failed', err as Error),
    );
  }, [mediaSettings.videoEffect]);

  useEffect(() => {
    return () => {
      leaveSession();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const getRoom = useCallback(() => studioManagerRef.current?.getRoom() ?? null, []);
  const value: ResilientStudioContextValue = {
    sessionId,
    getRoom,
    role,
    localStream,
    localMicStream,
    localScreenStream,
    screenStream: localScreenStream,
    audioStream,
    participants,
    isCameraOn,
    isMicOn,
    hasRaisedHand,
    isScreenSharing,
    isRecording,
    connectionState,
    connectionQuality,
    connectionMetrics,
    isReconnecting: isReconnectingDerived,
    isAutoRejoining,
    reconnectAttempt,
    maxRetries,
    globalAudioSettings,
    joinSession,
    leaveSession,
    toggleCamera,
    toggleMic,
    toggleRaiseHand,
    sendReaction,
    startScreenShare,
    stopScreenShare,
    updateParticipantVolume,
    toggleParticipantMute,
    startMediaAudioStream,
    stopMediaAudioStream,
    setBackgroundEffect,
  };

  return (
    <ResilientStudioContext.Provider value={value}>
      {children}
    </ResilientStudioContext.Provider>
  );
}
