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
import { recordingOrchestrator } from '@/lib/recording/RecordingOrchestrator';
import { LiveKitManager, type ParticipantStream, type BackgroundEffect } from '@/lib/streaming/LiveKitManager';
import { logger } from '@/lib/logger';
import type { RecordingQualitySettings, StreamType } from '@/types/recording';

// ─── Types ───────────────────────────────────────────────────────────────────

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
}

export interface GlobalAudioSetting {
  volume: number;
  muted: boolean;
}

// ─── Context interface ───────────────────────────────────────────────────────

interface ResilientStudioContextValue {
  // Session
  sessionId: string | null;
  role: 'host' | 'producer' | 'guest';

  // Streams
  localStream: MediaStream | null;
  localScreenStream: MediaStream | null;
  screenStream: MediaStream | null;
  audioStream: MediaStream | null;

  // Participant state
  participants: Map<string, StudioParticipant>;
  isCameraOn: boolean;
  isMicOn: boolean;
  hasRaisedHand: boolean;
  isScreenSharing: boolean;
  isRecording: boolean;

  // Connection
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

  // Controls
  toggleCamera: () => void;
  toggleMic: () => void;
  toggleRaiseHand: () => void;
  sendReaction: (emoji: string) => void;
  startScreenShare: () => Promise<void>;
  stopScreenShare: () => void;

  // Audio mixer
  updateParticipantVolume: (sourceId: string, volume: number) => void;
  toggleParticipantMute: (sourceId: string) => void;

  // Media audio (music/SFX playback in session)
  startMediaAudioStream: (audioElement: HTMLAudioElement) => Promise<void>;
  stopMediaAudioStream: () => void;

  // Background processor (blur or virtual background applied to camera track at the source)
  setBackgroundEffect: (effect: BackgroundEffect) => Promise<void>;
}

const defaultMetrics: ConnectionMetrics = { rtt: 0, packetLoss: 0, jitter: 0, bandwidth: 0, bitrate: 0 };

const ResilientStudioContext = createContext<ResilientStudioContextValue | null>(null);

export function useResilientStudio(): ResilientStudioContextValue {
  const ctx = useContext(ResilientStudioContext);
  if (!ctx) throw new Error('useResilientStudio must be used within ResilientStudioProvider');
  return ctx;
}

// ─── Provider ────────────────────────────────────────────────────────────────

interface ProviderProps {
  children: ReactNode;
}

export function ResilientStudioProvider({ children }: ProviderProps) {
  const { socket, isConnected } = useSocket();
  const { settings: mediaSettings } = useMediaSettings();
  const { user } = useUserProfile();
  const { projectIdForSession } = useSession();

  // Session
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [role, setRole] = useState<'host' | 'producer' | 'guest'>('guest');

  // Streams
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(null);
  const [audioStream, setAudioStream] = useState<MediaStream | null>(null);

  // Participant state
  const [participants, setParticipants] = useState<Map<string, StudioParticipant>>(new Map());
  const [isCameraOn, setIsCameraOn] = useState(true);
  const [isMicOn, setIsMicOn] = useState(true);
  const [hasRaisedHand, setHasRaisedHand] = useState(false);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [isRecording, setIsRecording] = useState(false);

  // Connection
  const [connectionState, setConnectionState] = useState<ConnectionState>('disconnected');
  const [connectionQuality, setConnectionQuality] = useState<ConnectionQuality>('good');
  const [connectionMetrics, setConnectionMetrics] = useState<ConnectionMetrics>(defaultMetrics);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [isAutoRejoining, setIsAutoRejoining] = useState(false);
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const maxRetries = 10;

  // Audio settings
  const [globalAudioSettings, setGlobalAudioSettings] = useState<Map<string, GlobalAudioSetting>>(new Map());

  // Refs
  const studioManagerRef = useRef<any>(null);
  const sessionIdRef = useRef<string | null>(null);
  const userInfoRef = useRef<{ userId: string; userName: string; role: 'host' | 'producer' | 'guest' } | null>(null);

  // LiveKit handles getUserMedia internally — local streams arrive via onLocalStreamsReady.

  // ── Join session ──────────────────────────────────────────────────────────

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
    setConnectionState('connecting');

    const camOn = config?.isCameraOn ?? true;
    const micOn = config?.isMicOn ?? true;

    try {
      const upsertParticipant = (p: ParticipantStream) => {
        setParticipants((prev) => {
          const next = new Map(prev);
          const existing = next.get(p.participantId);
          next.set(p.participantId, {
            socketId: p.participantId,
            userId: p.identity,
            userName: existing?.userName || p.identity,
            role: existing?.role || 'guest',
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
          if (streams.camera) setLocalStream(streams.camera);
          if (streams.audio) setLocalStream(streams.audio);
          if (streams.screen) setLocalScreenStream(streams.screen);
          setIsCameraOn(camOn);
          setIsMicOn(micOn);
        },
        onConnectionStateChanged: (state) => {
          if (state === 'connected') setConnectionState('connected');
          else if (state === 'connecting') setConnectionState('connecting');
          else if (state === 'reconnecting') setConnectionState('reconnecting');
          else setConnectionState('disconnected');
        },
        onConnectionQualityChanged: (_pid, quality) => {
          if (quality === 'excellent' || quality === 'good') setConnectionQuality(quality);
          else if (quality === 'poor') setConnectionQuality('poor');
          else setConnectionQuality('fair');
        },
        onError: (err) => logger.error('[ResilientStudio] LiveKit error', err),
      });

      await manager.join({
        roomName: sid,
        participantName: userName,
        enableCamera: camOn,
        enableMicrophone: micOn,
      });

      studioManagerRef.current = manager;

      // Apply the user's saved background effect to the published camera track.
      const savedEffect = mediaSettings.videoEffect;
      if (savedEffect) {
        const effect: BackgroundEffect =
          savedEffect.type === 'blur'
            ? { type: 'blur', radius: Number(savedEffect.value) || 10 }
            : savedEffect.value
              ? { type: 'virtual', imageUrl: savedEffect.value }
              : { type: 'none' };
        if (effect.type !== 'none') {
          await manager.setBackgroundEffect(effect).catch((err) =>
            logger.error('[ResilientStudio] applying saved background effect failed', err as Error),
          );
        }
      }
    } catch (err) {
      logger.error('[ResilientStudio] Failed to initialise LiveKit:', err);
      setConnectionState('disconnected');
    }
  }, [socket, isConnected]);

  // ── Leave session ─────────────────────────────────────────────────────────

  const leaveSession = useCallback(() => {
    const manager = studioManagerRef.current as LiveKitManager | null;
    if (manager) {
      manager.leave().catch((err) => logger.error('[ResilientStudio] LiveKit leave failed', err));
      studioManagerRef.current = null;
    }
    setLocalStream(null);
    setLocalScreenStream(null);
    setParticipants(new Map());
    setSessionId(null);
    setConnectionState('disconnected');
    setIsScreenSharing(false);
  }, []);

  // ── Socket participant events ─────────────────────────────────────────────

  useEffect(() => {
    if (!socket) return;

    const mergeParticipant = (data: any) => {
      setParticipants(prev => {
        const next = new Map(prev);
        const existing = next.get(data.socketId);
        next.set(data.socketId, {
          socketId: data.socketId,
          userId: data.userId || data.socketId,
          userName: data.userName || 'Guest',
          role: data.role || 'guest',
          stream: existing?.stream ?? null,
          screenStream: existing?.screenStream ?? null,
          isCameraOn: data.isCameraOn ?? existing?.isCameraOn ?? true,
          isMicOn: data.isMicOn ?? existing?.isMicOn ?? true,
          hasRaisedHand: data.hasRaisedHand ?? existing?.hasRaisedHand ?? false,
          isScreenSharing: data.isScreenSharing ?? existing?.isScreenSharing ?? false,
          connectionState: existing?.connectionState || 'connecting',
        });
        return next;
      });
    };

    const onParticipantJoined = (data: any) => mergeParticipant(data);
    const onExistingParticipants = (list: any[]) => list.forEach(mergeParticipant);

    const onCameraChanged = ({ socketId, isCameraOn }: any) => {
      setParticipants(prev => {
        const next = new Map(prev);
        const p = next.get(socketId);
        if (p) next.set(socketId, { ...p, isCameraOn });
        return next;
      });
    };

    const onMicChanged = ({ socketId, isMicOn }: any) => {
      setParticipants(prev => {
        const next = new Map(prev);
        const p = next.get(socketId);
        if (p) next.set(socketId, { ...p, isMicOn });
        return next;
      });
    };

    const onHandRaised = ({ socketId, hasRaisedHand }: any) => {
      setParticipants(prev => {
        const next = new Map(prev);
        const p = next.get(socketId);
        if (p) next.set(socketId, { ...p, hasRaisedHand });
        return next;
      });
    };

    const onScreenShareStarted = ({ socketId, stream }: any) => {
      setParticipants(prev => {
        const next = new Map(prev);
        const p = next.get(socketId);
        if (p) next.set(socketId, { ...p, isScreenSharing: true, screenStream: stream || p.screenStream });
        return next;
      });
    };

    const onScreenShareStopped = ({ socketId }: any) => {
      setParticipants(prev => {
        const next = new Map(prev);
        const p = next.get(socketId);
        if (p) next.set(socketId, { ...p, isScreenSharing: false, screenStream: null });
        return next;
      });
    };

    const onRecordingStarted = async (data: {
      recordingId: string;
      sessionId: string;
      recommendedQuality?: { videoQuality?: string; audioQuality?: string };
    }) => {
      setIsRecording(true);
      const participantId = user?.id || (user as unknown as { _id?: string })?._id;
      if (!participantId) {
        logger.warn('[ResilientStudio] cannot start local recording — no user');
        return;
      }
      if (!projectIdForSession) {
        logger.warn('[ResilientStudio] cannot start local recording — no project linked');
        return;
      }
      if (role === 'host') {
        // Host's own recording is started by useHostSession before emitting start-recording
        return;
      }
      const streams: Partial<Record<StreamType, MediaStream>> = {};
      if (localStream) {
        const videoTrack = localStream.getVideoTracks()[0];
        if (videoTrack?.enabled) streams.camera = localStream;
        const audioTrack = localStream.getAudioTracks()[0];
        if (audioTrack?.enabled) streams.audio = new MediaStream([audioTrack]);
      }
      if (localScreenStream) streams.screen = localScreenStream;
      if (Object.keys(streams).length === 0) {
        logger.warn('[ResilientStudio] no streams to record');
        return;
      }
      const qualitySettings: RecordingQualitySettings = {
        videoQuality: data.recommendedQuality?.videoQuality || '1080p',
        streamingQuality: '720p',
        audioQuality: data.recommendedQuality?.audioQuality || 'high',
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
        logger.error('[ResilientStudio] guest recording start failed', err as Error);
      }
    };

    const onRecordingStopped = () => {
      setIsRecording(false);
      if (role !== 'host') {
        recordingOrchestrator.stop().catch((err) =>
          logger.error('[ResilientStudio] guest recording stop failed', err as Error),
        );
      }
    };

    socket.on('participant-joined', onParticipantJoined);
    socket.on('existing-participants', onExistingParticipants);
    socket.on('participant-camera-changed', onCameraChanged);
    socket.on('participant-mic-changed', onMicChanged);
    socket.on('participant-hand-raised', onHandRaised);
    socket.on('screen-share-started', onScreenShareStarted);
    socket.on('screen-share-stopped', onScreenShareStopped);
    socket.on('recording-started', onRecordingStarted);
    socket.on('recording-stopped', onRecordingStopped);

    return () => {
      socket.off('participant-joined', onParticipantJoined);
      socket.off('existing-participants', onExistingParticipants);
      socket.off('participant-camera-changed', onCameraChanged);
      socket.off('participant-mic-changed', onMicChanged);
      socket.off('participant-hand-raised', onHandRaised);
      socket.off('screen-share-started', onScreenShareStarted);
      socket.off('screen-share-stopped', onScreenShareStopped);
      socket.off('recording-started', onRecordingStarted);
      socket.off('recording-stopped', onRecordingStopped);
    };
  }, [socket]);

  // ── Connection monitor ────────────────────────────────────────────────────

  useEffect(() => {
    if (!socket) return;

    const onReconnecting = (attempt: number) => {
      setIsReconnecting(true);
      setReconnectAttempt(attempt);
      setConnectionState('reconnecting');
      setConnectionQuality('disconnected');
    };

    const onReconnect = () => {
      setIsReconnecting(false);
      setReconnectAttempt(0);
      setConnectionState('connected');
      setConnectionQuality('good');
    };

    const onDisconnect = () => {
      setConnectionState('disconnected');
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

  // ── Controls ──────────────────────────────────────────────────────────────

  const toggleCamera = useCallback(() => {
    const manager = studioManagerRef.current as LiveKitManager | null;
    if (!manager) return;
    const next = !isCameraOn;
    manager.toggleCamera(next).catch((err) => logger.error('[ResilientStudio] toggleCamera failed', err));
    setIsCameraOn(next);
    socket?.emit('camera-toggle', { sessionId: sessionIdRef.current, isCameraOn: next });
  }, [isCameraOn, socket]);

  const toggleMic = useCallback(() => {
    const manager = studioManagerRef.current as LiveKitManager | null;
    if (!manager) return;
    const next = !isMicOn;
    manager.toggleMicrophone(next).catch((err) => logger.error('[ResilientStudio] toggleMic failed', err));
    setIsMicOn(next);
    socket?.emit('mic-toggle', { sessionId: sessionIdRef.current, isMicOn: next });
  }, [isMicOn, socket]);

  const toggleRaiseHand = useCallback(() => {
    setHasRaisedHand(prev => {
      const next = !prev;
      socket?.emit('raise-hand', { sessionId: sessionIdRef.current, hasRaisedHand: next });
      return next;
    });
  }, [socket]);

  const sendReaction = useCallback((emoji: string) => {
    socket?.emit('send-reaction', { sessionId: sessionIdRef.current, emoji });
  }, [socket]);

  const startScreenShare = useCallback(async () => {
    const manager = studioManagerRef.current as LiveKitManager | null;
    if (!manager) return;
    try {
      await manager.publishScreen();
      setIsScreenSharing(true);
      socket?.emit('screen-share-start', { sessionId: sessionIdRef.current });
    } catch (err) {
      logger.error('[ResilientStudio] Screen share failed:', err);
    }
  }, [socket]);

  const stopScreenShare = useCallback(() => {
    const manager = studioManagerRef.current as LiveKitManager | null;
    if (manager) {
      manager.unpublishScreen().catch((err) => logger.error('[ResilientStudio] unpublishScreen failed', err));
    }
    setLocalScreenStream(null);
    setIsScreenSharing(false);
    socket?.emit('screen-share-stop', { sessionId: sessionIdRef.current });
  }, [socket]);

  // ── Audio mixer ───────────────────────────────────────────────────────────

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

  // ── Media audio ───────────────────────────────────────────────────────────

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
    const manager = studioManagerRef.current as LiveKitManager | null;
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

  // ── Cleanup ───────────────────────────────────────────────────────────────

  useEffect(() => {
    return () => {
      leaveSession();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ─────────────────────────────────────────────────────────────────────────

  const value: ResilientStudioContextValue = {
    sessionId,
    role,
    localStream,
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
    isReconnecting,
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
