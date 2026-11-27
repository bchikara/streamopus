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
import { useReactionSlowDown } from '@/hooks/useReactionSlowDown';
import { useStudioParticipantSync } from '@/hooks/useStudioParticipantSync';
import { useRecordingModeSync } from '@/hooks/useRecordingModeSync';
import { useGuestRecordingTrigger } from '@/hooks/useGuestRecordingTrigger';
import { useTakeControlSync } from '@/hooks/useTakeControlSync';
import { useStudioSocketRejoin } from '@/hooks/useStudioSocketRejoin';
import { LiveKitManager, type ParticipantStream, type BackgroundEffect, type CaptureQuality } from '@/lib/streaming/LiveKitManager';
import { useRecording } from '@/contexts/RecordingContext';
import { toBackgroundEffect } from '@/lib/video/cameraEffects';
import { useRecordOriginalCamera } from '@/hooks/useRecordOriginalCamera';
import { liveKitRoomFor } from '@/lib/streaming/roomSwitch';

const CAPTURE: readonly CaptureQuality[] = ['480p', '720p', '1080p', '4k'];
const asCaptureQuality = (q: string): CaptureQuality => (CAPTURE as readonly string[]).includes(q) ? (q as CaptureQuality) : '1080p';
import { recordingOrchestrator } from '@/lib/recording/RecordingOrchestrator';
import { logger } from '@/lib/logger';
import { stageStore } from '@/lib/studio/stageStore';
import { useLocalDevices } from '@/hooks/useLocalDevices';
import { useAutoRejoin } from '@/hooks/useAutoRejoin';
import { useStageRouting } from '@/hooks/useStageRouting';
import { identityDecision, IdentityChangedError, userIdOfToken, type StudioRemoval } from '@/lib/studio/identityGuard';

import type { ConnectionState, ConnectionQuality, ConnectionMetrics, StudioParticipant, GlobalAudioSetting, ResilientStudioContextValue } from './studioTypes';
export type { ConnectionState, ConnectionQuality, ConnectionMetrics, StudioParticipant, GlobalAudioSetting } from './studioTypes';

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

interface ProviderProps {
  children: ReactNode;
}

export function ResilientStudioProvider({ children }: ProviderProps) {
  const { socket, isConnected } = useSocket();
  const { settings: mediaSettings, updateSettings: updateMediaSettings } = useMediaSettings();
  const { qualitySettings } = useRecording();
  // Read at join time (and on every rejoin): the devices picked in the green
  // room and the recording quality, which sets the camera's capture size.
  const captureRef = useRef({ cameraId: mediaSettings.selectedCamera, micId: mediaSettings.selectedMicrophone, quality: qualitySettings.videoQuality, fps: qualitySettings.frameRate });
  captureRef.current = { cameraId: mediaSettings.selectedCamera, micId: mediaSettings.selectedMicrophone, quality: qualitySettings.videoQuality, fps: qualitySettings.frameRate };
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
  // The camera the local recorder takes: the processed picture, or the original (useRecordOriginalCamera).
  const [localRecordStream, setLocalRecordStream] = useState<MediaStream | null>(null);
  const [recordOriginal] = useRecordOriginalCamera();
  const recordOriginalRef = useRef(recordOriginal);
  recordOriginalRef.current = recordOriginal;
  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(null);
  const [audioStream, setAudioStream] = useState<MediaStream | null>(null);

  const [participants, setParticipants] = useState<Map<string, StudioParticipant>>(new Map());
  const [isCameraOn, setIsCameraOn] = useState(true);
  const [isMicOn, setIsMicOn] = useState(true);
  const [hasRaisedHand, setHasRaisedHand] = useState(false);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  // This browser's own recorder (the room can record while it is not, e.g. it failed to start).
  const [isLocalRecording, setIsLocalRecording] = useState(false);

  const [livekitState, setLivekitState] = useState<ConnectionState>('disconnected');
  const [socketState, setSocketState] = useState<ConnectionState>('connected');
  const connectionState = deriveConnectionState(livekitState, socketState);
  const [connectionQuality, setConnectionQuality] = useState<ConnectionQuality>('good');
  const isReconnectingDerived = connectionState === 'reconnecting' || connectionState === 'disconnected';
  const [connectionMetrics] = useState<ConnectionMetrics>(defaultMetrics);
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const maxRetries = 10;

  const [globalAudioSettings, setGlobalAudioSettings] = useState<Map<string, GlobalAudioSetting>>(new Map());

  const studioManagerRef = useRef<LiveKitManager | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const { toggleCamera, toggleMic, onDeviceLost, deviceNotice, retryDevice, dismissDeviceNotice, wantedDevices } = useLocalDevices({
    managerRef: studioManagerRef, sessionIdRef, socket, isCameraOn, isMicOn, setIsCameraOn, setIsMicOn,
  });
  const userInfoRef = useRef<{ userId: string; userName: string; role: 'host' | 'producer' | 'guest' } | null>(null);
  const [removed, setRemoved] = useState<StudioRemoval | null>(null);
  const stoppedRef = useRef(false);
  const mediaRef = useRef({ isCameraOn, isMicOn });
  mediaRef.current = { isCameraOn, isMicOn };

  // Out of the room for good (lib/studio/identityGuard.ts): no automatic rejoin, and no
  // leave-studio from this tab, whose socket may already speak for the other account.
  const stopStudio = useCallback((why: StudioRemoval) => {
    logger.warn('[ResilientStudio] Stopped', { why });
    stoppedRef.current = true;
    sessionIdRef.current = null;
    const manager = studioManagerRef.current;
    studioManagerRef.current = null;
    manager?.leave().catch((err) => logger.warn('[ResilientStudio] leave after stop failed', { error: String(err) }));
    setRemoved((r) => r ?? why);
  }, []);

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
    wantedDevices.current = { camera: camOn, microphone: micOn };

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
            photo: p.photo,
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
          setLocalRecordStream(streams.cameraRecord || null);
          setLocalMicStream(streams.audio || null);
          if (streams.screen) setLocalScreenStream(streams.screen);
          // A recording in progress resumes on republished tracks (reconnect,
          // device switch, camera toggled) in a new segment instead of being
          // cut short. No-op when idle or when the tracks did not change. (S-1)
          recordingOrchestrator.updateStreams({
            camera: streams.cameraRecord || streams.camera || undefined,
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
        onLocalTrackEnded: (source) => onDeviceLost(source),
        onEffectFallback: (message) => showToast('info', message),
        onReplaced: () => stopStudio('replaced'),
        onIdentityChanged: () => stopStudio('identity-changed'),
      });

      // The saved effect goes on before join, so the camera is processed before it is first published (no raw flash).
      await manager.setBackgroundEffect(toBackgroundEffect(mediaSettings.videoEffect));
      manager.setRecordOriginal(recordOriginalRef.current);

      await manager.join({
        // The main room, or the breakout room the server put this person in (lib/streaming/roomSwitch.ts).
        roomName: liveKitRoomFor(sid),
        identity: userId,
        participantName: userName,
        enableCamera: camOn,
        enableMicrophone: micOn,
        videoQuality: asCaptureQuality(captureRef.current.quality),
        frameRate: captureRef.current.fps === 60 ? 60 : 30,
        cameraId: captureRef.current.cameraId,
        micId: captureRef.current.micId,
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
    } catch (err) {
      if (err instanceof IdentityChangedError) { stopStudio('identity-changed'); setLivekitState('disconnected'); return; }
      logger.error('[ResilientStudio] Failed to initialise LiveKit:', err);
      setLivekitState('disconnected');
    }
  }, [socket, isConnected, showToast, mediaSettings.videoEffect, onDeviceLost, wantedDevices, stopStudio]);

  const { attempt: rejoinAttempt } = useAutoRejoin({
    livekitState, sessionIdRef, managerRef: studioManagerRef,
    rejoin: async () => {
      const u = userInfoRef.current;
      const sid = sessionIdRef.current;
      // What they had on before the drop (the drop itself unpublished everything).
      const want = wantedDevices.current;
      let current: string | null = null;
      try { current = userIdOfToken(localStorage.getItem('token')); } catch { /* storage blocked: the token endpoint still checks */ }
      // Rejoining as whoever the browser holds now would kick the other tab: stop instead.
      if (u && current && identityDecision({ joinedUserId: u.userId, currentUserId: current }) !== 'rejoin') { stopStudio('identity-changed'); return; }
      if (u && sid) await joinSession(sid, u.userId, u.userName, u.role, { isCameraOn: want.camera, isMicOn: want.microphone });
    },
  });
  const isAutoRejoining = rejoinAttempt > 0;

  const leaveSession = useCallback(() => {
    if (sessionIdRef.current) socket?.emit('leave-studio', sessionIdRef.current);
    // Leaving on purpose: no automatic rejoin (hooks/useAutoRejoin.ts).
    sessionIdRef.current = null;
    stageStore.reset();
    const manager = studioManagerRef.current;
    if (manager) {
      manager.leave().catch((err) => logger.error('[ResilientStudio] LiveKit leave failed', err));
      studioManagerRef.current = null;
    }
    setLocalStream(null);
    setLocalRecordStream(null);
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
  const applyRouting = useStageRouting({
    socket, managerRef: studioManagerRef, myIdRef: userInfoRef, sessionIdRef, onError: stageError,
  });

  // Breakout rooms: leave this LiveKit room and join liveKitRoomFor(session) with the same devices.
  const switchRoom = useCallback(async () => {
    const u = userInfoRef.current;
    const sid = sessionIdRef.current;
    if (!u || !sid) return;
    const old = studioManagerRef.current;
    studioManagerRef.current = null;
    await old?.leave().catch((err) => logger.warn('[ResilientStudio] leave before room switch failed', { error: String(err) }));
    const want = wantedDevices.current;
    await joinSession(sid, u.userId, u.userName, u.role, { isCameraOn: want.camera, isMicOn: want.microphone });
    applyRouting();
  }, [joinSession, wantedDevices, applyRouting]);

  useRecordingModeSync(socket, sessionId, showToast);
  // Countdown and pause state for every role, and this browser's recorder pausing with the room.
  useTakeControlSync(socket, sessionId);
  useGuestRecordingTrigger({
    socket,
    role,
    user,
    projectIdForSession,
    isCameraOn,
    isMicOn,
    localStream: localRecordStream ?? localStream,
    localMicStream,
    localScreenStream,
    onRecordingStateChange: setIsRecording,
    onLocalRecorderChange: setIsLocalRecording,
  });

  const stopForIdentity = useCallback(() => stopStudio('identity-changed'), [stopStudio]);
  useStudioSocketRejoin({
    socket, sessionIdRef, userInfoRef, mediaRef, stoppedRef, stop: stopForIdentity,
    setSocketState, setReconnectAttempt, setConnectionQuality,
  });

  const toggleRaiseHand = useCallback(() => {
    setHasRaisedHand(prev => {
      const next = !prev;
      socket?.emit('raise-hand-changed', { sessionId: sessionIdRef.current, hasRaisedHand: next });
      return next;
    });
  }, [socket]);

  useReactionSlowDown(socket, showToast);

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
      // The caller says what happened; swallowing this showed "started" after a cancel.
      throw err;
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
    manager.setBackgroundEffect(toBackgroundEffect(mediaSettings.videoEffect)).catch((err) =>
      logger.error('[ResilientStudio] mid-call effect sync failed', err as Error),
    );
  }, [mediaSettings.videoEffect]);

  useEffect(() => { studioManagerRef.current?.setRecordOriginal(recordOriginal); }, [recordOriginal]);

  useEffect(() => {
    return () => {
      leaveSession();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const getRoom = useCallback(() => studioManagerRef.current?.getRoom() ?? null, []);
  const watchSceneSources = useCallback((identity: string | null) => studioManagerRef.current?.setSceneSourceFeed(identity), []);
  const setCaptureQuality = useCallback(async (quality: string, fps?: number) => {
    await studioManagerRef.current?.setCaptureQuality(asCaptureQuality(quality), fps === undefined ? undefined : fps === 60 ? 60 : 30);
  }, []);
  const switchDevice = useCallback(async (kind: 'camera' | 'microphone', deviceId: string) => {
    await studioManagerRef.current?.switchDevice(kind, deviceId);
    updateMediaSettings(kind === 'camera' ? { selectedCamera: deviceId } : { selectedMicrophone: deviceId });
  }, [updateMediaSettings]);
  const value: ResilientStudioContextValue = {
    sessionId,
    getRoom,
    watchSceneSources,
    role,
    localStream,
    localRecordStream,
    localMicStream,
    localScreenStream,
    screenStream: localScreenStream,
    audioStream,
    participants,
    isCameraOn,
    isMicOn,
    deviceNotice,
    retryDevice,
    dismissDeviceNotice,
    hasRaisedHand,
    isScreenSharing,
    isRecording,
    isLocalRecording,
    connectionState,
    connectionQuality,
    connectionMetrics,
    isReconnecting: isReconnectingDerived,
    isAutoRejoining,
    removed,
    stopStudio,
    // One ladder for both transports: the socket's reconnects and the video room's rejoins.
    reconnectAttempt: Math.max(reconnectAttempt, rejoinAttempt),
    maxRetries,
    globalAudioSettings,
    joinSession,
    leaveSession,
    switchRoom,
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
    setCaptureQuality,
    switchDevice,
  };

  return (
    <ResilientStudioContext.Provider value={value}>
      {children}
    </ResilientStudioContext.Provider>
  );
}
