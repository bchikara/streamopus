'use client';

// Studio session context backed by LiveKitManager. Owns participant state,
// local/remote streams, and triggers per-participant recording on host signal.
import { useExtraScreens } from '@/hooks/useExtraScreens';
import React, { useState, useCallback, useRef, useEffect, useMemo, ReactNode } from 'react';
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
import { LiveKitManager } from '@/lib/streaming/LiveKitManager';
import { RoomConnectError } from '@/lib/streaming/joinErrors';
import { useRecording } from '@/contexts/RecordingContext';
import { toBackgroundEffect } from '@/lib/video/cameraEffects';
import { lookForCamera } from '@/lib/video/cameraLook';
import { useRecordOriginalCamera } from '@/hooks/useRecordOriginalCamera';
import { liveKitRoomFor } from '@/lib/streaming/roomSwitch';
import { logger } from '@/lib/logger';
import { stageStore } from '@/lib/studio/stageStore';
import { createKeyedStore } from '@/lib/studio/keyedStore';
import { useLocalDevices } from '@/hooks/useLocalDevices';
import { useAutoRejoin } from '@/hooks/useAutoRejoin';
import { useStageRouting } from '@/hooks/useStageRouting';
import { identityDecision, IdentityChangedError, MeetingFullError, userIdOfToken, type StudioRemoval } from '@/lib/studio/identityGuard';
import { cookieSessionUser } from '@/lib/auth/session';
import { asCaptureQuality, defaultMetrics, deriveConnectionState, managerCallbacks, useManagerControls, useStudioAudio, whileCurrent } from './studioProviderParts';
import {
  StudioActionsContext, StudioStateContext, StudioStoresContext, useStableActions, useStudioActions, useStudioState,
  useParticipants, useAudioSettings, type StudioStores,
} from './studioStores';

import type { ConnectionState, ConnectionQuality, ConnectionMetrics, StudioParticipant, GlobalAudioSetting, ResilientStudioContextValue, StudioState } from './studioTypes';
export type { ConnectionState, ConnectionQuality, ConnectionMetrics, StudioParticipant, GlobalAudioSetting, StudioActions, StudioState } from './studioTypes';
export { useStudioActions, useStudioState, useParticipant, useParticipantIds, useParticipants, useParticipantsSelector, useAudioSetting, sameList } from './studioStores';

/**
 * Everything at once (state, actions, participants, volume settings), for older callers.
 * Re-renders on any change to any of them: new code reads useStudioActions,
 * useStudioState, useParticipant or useAudioSetting instead (contexts/studioStores.ts).
 */
export function useResilientStudio(): ResilientStudioContextValue {
  const actions = useStudioActions();
  const state = useStudioState();
  const participants = useParticipants();
  const globalAudioSettings = useAudioSettings();
  return useMemo(() => ({ ...state, ...actions, participants, globalAudioSettings }), [state, actions, participants, globalAudioSettings]);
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
  // This camera's colour, look and touch up (remembered per camera, lib/video/cameraLook.ts).
  const cameraLook = useMemo(() => lookForCamera(mediaSettings.cameraLooks, mediaSettings.selectedCamera), [mediaSettings.cameraLooks, mediaSettings.selectedCamera]);
  const cameraLookRef = useRef(cameraLook);
  cameraLookRef.current = cameraLook;
  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(null);

  // Participants and per-source volume live in keyed stores, read per person (contexts/studioStores.ts).
  const [stores] = useState<StudioStores>(() => ({ participants: createKeyedStore<StudioParticipant>(), audio: createKeyedStore<GlobalAudioSetting>() }));
  const participantsStore = stores.participants;
  const [isCameraOn, setIsCameraOn] = useState(false); // Off until a join says otherwise (useLocalDevices beginJoin).
  const [isMicOn, setIsMicOn] = useState(false);
  const [hasRaisedHand, setHasRaisedHand] = useState(false);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  // This browser's own recorder (the room can record while it is not, e.g. it failed to start).
  const [isLocalRecording, setIsLocalRecording] = useState(false);

  const [livekitState, setLivekitState] = useState<ConnectionState>('disconnected');
  /** The last join could not reach the video server (lib/streaming/joinErrors.ts); cleared once connected. */
  const [videoServerUnreachable, setVideoServerUnreachable] = useState(false);
  useEffect(() => { if (livekitState === 'connected') setVideoServerUnreachable(false); }, [livekitState]);
  const [socketState, setSocketState] = useState<ConnectionState>('connected');
  const connectionState = deriveConnectionState(livekitState, socketState);
  const [connectionQuality, setConnectionQuality] = useState<ConnectionQuality>('good');
  const isReconnectingDerived = connectionState === 'reconnecting' || connectionState === 'disconnected';
  const [connectionMetrics] = useState<ConnectionMetrics>(defaultMetrics);
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const maxRetries = 10;

  const studioManagerRef = useRef<LiveKitManager | null>(null);
  /** The newest manager made by joinSession, set before its join finishes (studioManagerRef is set after). */
  const latestManagerRef = useRef<LiveKitManager | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const { toggleCamera, toggleMic, onDeviceLost, onDeviceFailed, deviceNotice, retryDevice, dismissDeviceNotice, wantedDevices, beginJoin } = useLocalDevices({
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
    beginJoin({ camera: camOn, microphone: micOn });
    let self: LiveKitManager | null = null;

    try {
      // This join's manager is the tab's one from here; an older one (a join still running, or one left
      // connected) is left, and its callbacks no longer speak for the tab (studioProviderParts.whileCurrent).
      const previous = latestManagerRef.current;
      const manager = new LiveKitManager(whileCurrent(managerCallbacks({
        participants: participantsStore, userInfoRef, sessionIdRef, socket, showToast, setLivekitState, setConnectionQuality,
        setLocal: (l) => {
          setLocalStream(l.camera);
          setLocalRecordStream(l.record);
          setLocalMicStream(l.mic);
          if (l.screen) setLocalScreenStream(l.screen);
        },
        setFlags: (camOn, micOn) => { setIsCameraOn(camOn); setIsMicOn(micOn); },
        onScreenShareEnded: () => { setLocalScreenStream(null); setIsScreenSharing(false); },
        onDeviceLost, onDeviceFailed, stopStudio,
      }), () => latestManagerRef.current === self));
      self = manager;
      latestManagerRef.current = manager;
      if (previous) void previous.leave().catch((err) => logger.warn('[ResilientStudio] leaving the older connection failed', { error: String(err) }));

      // The saved effect goes on before join, so the camera is processed before it is first published (no raw flash).
      await manager.setBackgroundEffect(toBackgroundEffect(mediaSettings.videoEffect));
      await manager.setCameraLook(cameraLookRef.current);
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
      if (err instanceof MeetingFullError) { stopStudio('meeting-full'); setLivekitState('disconnected'); return; }
      // A newer join replaced this one (and left it): that one speaks for the tab now.
      if (self && latestManagerRef.current !== self) return;
      // Nothing half-joined stays in the room: the retry starts clean.
      if (self) void (self as LiveKitManager).leave().catch(() => undefined);
      if (err instanceof RoomConnectError) {
        logger.warn('[ResilientStudio] the video server could not be reached', { wsUrl: err.wsUrl, error: err.reason.message });
        setVideoServerUnreachable(true);
      } else logger.error('[ResilientStudio] Failed to initialise LiveKit:', err);
      setLivekitState('disconnected');
    }
  }, [socket, isConnected, showToast, mediaSettings.videoEffect, onDeviceLost, onDeviceFailed, beginJoin, stopStudio, participantsStore]);

  const { attempt: rejoinAttempt, retryNow: retryConnection } = useAutoRejoin({
    livekitState, sessionIdRef, managerRef: studioManagerRef,
    rejoin: async () => {
      const u = userInfoRef.current;
      const sid = sessionIdRef.current;
      // What they had on before the drop (the drop itself unpublished everything).
      const want = wantedDevices.current;
      let current: string | null = null;
      try { current = userIdOfToken(localStorage.getItem('token')) ?? cookieSessionUser(); } catch { current = cookieSessionUser(); }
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
    participantsStore.set(new Map());
    setSessionId(null);
    setLivekitState('disconnected');
    setIsScreenSharing(false);
  }, [socket, participantsStore]);

  useStudioParticipantSync({ socket, store: participantsStore });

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
  const roomNow = useCallback(() => studioManagerRef.current?.getRoom() ?? null, []);
  const extraScreens = useExtraScreens(roomNow, isScreenSharing);
  const shareAnotherScreen = extraScreens.add;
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
    localExtraScreens: extraScreens.streams,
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

  const { audioStream, updateParticipantVolume, toggleParticipantMute, startMediaAudioStream, stopMediaAudioStream } = useStudioAudio(stores.audio);

  const { setBackgroundEffect, getRoom, watchSceneSources, setCaptureQuality } = useManagerControls(studioManagerRef, mediaSettings.videoEffect, recordOriginal, cameraLook);

  useEffect(() => {
    return () => {
      leaveSession();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const switchDevice = useCallback(async (kind: 'camera' | 'microphone', deviceId: string) => {
    await studioManagerRef.current?.switchDevice(kind, deviceId);
    updateMediaSettings(kind === 'camera' ? { selectedCamera: deviceId } : { selectedMicrophone: deviceId });
  }, [updateMediaSettings]);
  const reconnectShown = Math.max(reconnectAttempt, rejoinAttempt);
  const state = useMemo<StudioState>(() => ({
    sessionId, role,
    localStream, localRecordStream, localMicStream, localScreenStream, screenStream: localScreenStream, audioStream,
    localExtraScreens: extraScreens.streams, canShareAnotherScreen: extraScreens.canAdd,
    isCameraOn, isMicOn, hasRaisedHand, isScreenSharing, isRecording, isLocalRecording,
    connectionState, connectionQuality, connectionMetrics,
    isReconnecting: isReconnectingDerived, isAutoRejoining, removed,
    // One ladder for both transports: the socket's reconnects and the video room's rejoins.
    reconnectAttempt: reconnectShown, maxRetries, deviceNotice, videoServerUnreachable,
  }), [videoServerUnreachable, sessionId, role, localStream, localRecordStream, localMicStream, localScreenStream, audioStream, extraScreens.streams, extraScreens.canAdd, isCameraOn, isMicOn, hasRaisedHand,
    isScreenSharing, isRecording, isLocalRecording, connectionState, connectionQuality, connectionMetrics, isReconnectingDerived, isAutoRejoining,
    removed, reconnectShown, deviceNotice]);

  // One object for the provider's lifetime: each function calls the latest version (studioStores.ts useStableActions).
  const actions = useStableActions({
    getRoom, watchSceneSources, stopStudio, joinSession, leaveSession, switchRoom, toggleCamera, toggleMic,
    setCaptureQuality, switchDevice, retryDevice, retryConnection, dismissDeviceNotice, toggleRaiseHand, sendReaction,
    startScreenShare, shareAnotherScreen, stopScreenShare, updateParticipantVolume, toggleParticipantMute,
    startMediaAudioStream, stopMediaAudioStream, setBackgroundEffect,
  });

  return (
    <StudioStoresContext.Provider value={stores}>
      <StudioActionsContext.Provider value={actions}>
        <StudioStateContext.Provider value={state}>
          {children}
        </StudioStateContext.Provider>
      </StudioActionsContext.Provider>
    </StudioStoresContext.Provider>
  );
}
