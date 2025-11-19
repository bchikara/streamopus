'use client';

/**
 * Resilient Studio Context
 *
 * Enhanced version of StudioContext with:
 * - Automatic reconnection (like Zoom/Meet)
 * - Rejoin after page reload
 * - Connection quality monitoring
 * - WebRTC streaming with MediaMTX
 * - Discord-like connection management (production-grade)
 */

import React, { createContext, useContext, useEffect, useState, ReactNode, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useSocket } from './SocketContext';
import { useMediaSettings } from './MediaSettingsContext';
import { useRecording } from './RecordingContext';
import { MultiStreamManager } from '@/lib/streaming/MultiStreamManager';
import { WebRTCPlayerWithReconnection, WebRTCReconnectionManager } from '@/lib/streaming/WebRTCReconnectionManager';
import type { StudioRole, LayoutType, ConnectionState, ConnectionQuality, ParticipantConnectionState } from '@/types/studio';
import {
  ConnectionManager,
  ConnectionCallbacks,
  ConnectionState as CMConnectionState,
  ConnectionQuality as CMConnectionQuality,
  ConnectionMetrics,
} from '@/lib/connection';
import { connectionStateManager, ConnectionPhase } from '@/lib/connection/ConnectionStateManager';

// Auto-rejoin configuration (Zoom-style)
const AUTO_REJOIN_STORAGE_KEY = 'opus_studio_last_session';
const AUTO_REJOIN_WINDOW_MS = 5 * 60 * 1000; // 5 minutes

interface StoredSessionData {
  sessionId: string;
  userId: string;
  userName: string;
  role: StudioRole;
  timestamp: number;
}

export interface ResilientParticipant {
  socketId: string;
  participantId: string;
  userId: string;
  userName: string;
  role: StudioRole;
  stream: MediaStream | null; // DEPRECATED: Use cameraStream instead. Kept for backward compatibility.
  cameraStream: MediaStream | null; // Camera stream (video + mic) - USE THIS for video display
  mediaStream: MediaStream | null; // Media audio stream (host only) - played separately via audio element
  screenStream: MediaStream | null; // Screen share stream (video + optional audio)
  isCameraOn: boolean;
  isMicOn: boolean;
  isScreenSharing: boolean;
  hasRaisedHand: boolean;
  connectionQuality: ConnectionQuality;
  connectionState: ParticipantConnectionState; // Connection state tracking
  reconnectingSince?: number; // Timestamp when reconnection started
  streamPath: string | null;
}

interface ResilientStudioContextValue {
  // Connection state
  connectionState: ConnectionState;
  connectionQuality: ConnectionQuality;
  isReconnecting: boolean;
  reconnectAttempt: number;
  isAutoRejoining: boolean; // Auto-rejoin in progress (page load / network restore)

  // Discord-like connection management (production-grade)
  connectionMetrics: ConnectionMetrics | null;
  maxRetries: number;
  connectionManager: ConnectionManager | null;

  // Participants
  participants: Map<string, ResilientParticipant>;
  localStream: MediaStream | null;
  localScreenStream: MediaStream | null; // 🔧 FIX: Local screen share stream for recording

  // Media state
  isCameraOn: boolean;
  isMicOn: boolean;
  isScreenSharing: boolean;
  hasRaisedHand: boolean;

  // Session state
  isRecording: boolean;
  layout: LayoutType;
  sessionId: string | null;

  // Actions
  joinSession: (sessionId: string, userId: string, userName: string, role: StudioRole) => Promise<void>;
  leaveSession: () => void;
  toggleCamera: () => Promise<void>;
  toggleMic: () => Promise<void>;
  startScreenShare: (screenStream: MediaStream) => Promise<void>;
  stopScreenShare: () => void;
  toggleScreenShare: () => void;
  toggleRaiseHand: () => void;
  sendReaction: (emoji: string) => void;
  startRecording: () => void;
  stopRecording: () => void;
  updateLayout: (layout: LayoutType) => void;
  muteParticipant: (socketId: string, type: 'audio' | 'video') => void;

  // Reconnection
  manualReconnect: () => Promise<void>;

  // Media audio streaming
  startMediaAudioStream: (audioElement: HTMLAudioElement) => Promise<void>;
  stopMediaAudioStream: () => Promise<void>;

  // Additional sources (HDMI, external cameras, etc.)
  startAdditionalSource: (sourceId: string, sourceName: string, stream: MediaStream, sourceType: 'video' | 'audio') => Promise<void>;
  stopAdditionalSource: (sourceId: string) => void;
  remoteAdditionalSources: Map<string, {
    id: string;
    socketId: string;
    userId: string;
    name: string;
    type: 'video' | 'audio';
    stream: MediaStream | null;
  }>;

  // Audio mixing (broadcast control)
  // Map key is sourceId (format: 'userId-sourceType' or 'userId-sourceType-index')
  globalAudioSettings: Map<string, { volume: number; muted: boolean }>;

  // New sourceId-based functions
  updateSourceVolume: (sourceId: string, volume: number, sourceType?: string, sourceName?: string) => void;
  toggleSourceMute: (sourceId: string, sourceType?: string, sourceName?: string) => void;

  // Legacy userId-based functions (for backward compatibility)
  updateParticipantVolume: (userId: string, volume: number) => void;
  toggleParticipantMute: (userId: string) => void;
}

const ResilientStudioContext = createContext<ResilientStudioContextValue | null>(null);

export const useResilientStudio = () => {
  const context = useContext(ResilientStudioContext);
  if (!context) {
    throw new Error('useResilientStudio must be used within a ResilientStudioProvider');
  }
  return context;
};

interface ResilientStudioProviderProps {
  children: ReactNode;
}

export const ResilientStudioProvider: React.FC<ResilientStudioProviderProps> = ({ children }) => {
  const router = useRouter();
  const { socket, isConnected } = useSocket();
  const { settings: mediaSettings } = useMediaSettings();
  const {
    currentSession: recordingCurrentSession,  // ✅ FIX: For checking if recording session is initialized
    startSession: recordingStartSession,  // ✅ FIX: For initializing recording session
    startRecording: recordingStartRecording,
    stopRecording: recordingStopRecording,
    endSession: endRecordingSession,  // ✅ NEW: For triggering upload on leave
    replaceRecorderStream,  // ✅ FIX #3: For replacing stream after WebRTC reconnection
    recordingState  // ✅ FIX: State machine state for accurate recording state checks
  } = useRecording();

  // Streaming managers
  const multiStreamManagerRef = useRef<MultiStreamManager | null>(null);
  const playerManagersRef = useRef<Map<string, WebRTCPlayerWithReconnection>>(new Map());
  const additionalSourcePublishersRef = useRef<Map<string, WebRTCReconnectionManager>>(new Map());

  // Discord-like connection manager (production-grade)
  const connectionManagerRef = useRef<ConnectionManager | null>(null);

  // User info refs (for quick reconnection without stale closures)
  const currentUserIdRef = useRef<string | null>(null);
  const currentUserNameRef = useRef<string | null>(null);
  const currentUserRoleRef = useRef<StudioRole | null>(null);
  const sessionIdRef = useRef<string | null>(null); // ✅ FIX: Ref for sessionId to avoid stale closures
  const localStreamRef = useRef<MediaStream | null>(null); // ✅ WEBRTC FIX: Ref for atomic stream updates

  // State
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [participants, setParticipants] = useState<Map<string, ResilientParticipant>>(new Map());
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(null); // 🔧 FIX: Track local screen share stream

  // Connection state
  const [connectionState, setConnectionState] = useState<ConnectionState>('disconnected');
  const [connectionQuality, setConnectionQuality] = useState<ConnectionQuality>('good');
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const [isAutoRejoining, setIsAutoRejoining] = useState(false); // Auto-rejoin in progress

  // Discord-like connection management state
  const [connectionMetrics, setConnectionMetrics] = useState<ConnectionMetrics | null>(null);
  const [maxRetries] = useState(5);

  // Media state
  const [isCameraOn, setIsCameraOn] = useState(true);
  const [isMicOn, setIsMicOn] = useState(true);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [hasRaisedHand, setHasRaisedHand] = useState(false);

  // Session state
  const [isRecording, setIsRecording] = useState(false);
  const [layout, setLayout] = useState<LayoutType>('grid-2x2');

  // Remote additional sources state
  const [remoteAdditionalSources, setRemoteAdditionalSources] = useState<Map<string, {
    id: string;
    socketId: string;
    userId: string;
    name: string;
    type: 'video' | 'audio';
    stream: MediaStream | null;
  }>>(new Map());

  // Global audio mixing settings (broadcast control)
  const [globalAudioSettings, setGlobalAudioSettings] = useState<Map<string, {
    volume: number; // 0-100
    muted: boolean;
  }>>(new Map());

  /**
   * REMOVED: Stream combining is no longer needed
   * Camera and media streams are kept completely separate to avoid performance issues
   * - VideoPlayer displays cameraStream (video + mic)
   * - MediaAudioPlayer plays mediaStream (media audio) separately
   */

  /**
   * Browser close/refresh detection - cleanup on page unload
   */
  useEffect(() => {
    if (!socket || !sessionId) return;

    const handlePageHide = () => {
      console.log('🚪 [ResilientStudio] Page closing/refreshing - immediate cleanup');

      // Send explicit leave signal via Socket.IO
      // This will trigger immediate removal (no timeout)
      if (socket && sessionId) {
        socket.emit('browser-close', {
          sessionId,
          userId: currentUserIdRef.current
        });
      }
    };

    // pagehide is more reliable than beforeunload for cleanup
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [socket, sessionId]);

  /**
   * Initialize Discord-like ConnectionManager (production-grade)
   */
  useEffect(() => {
    if (!sessionId || !currentUserIdRef.current || !currentUserRoleRef.current || !socket || !isConnected) {
      return;
    }

    console.log('[ResilientStudio] 🔌 Initializing ConnectionManager...');

    const callbacks: ConnectionCallbacks = {
      onConnect: async () => {
        console.log('[ResilientStudio] ConnectionManager.onConnect - connection established');
        // Connection already established via Socket.IO + WebRTC
        // This is called during initialization
      },

      onDisconnect: async () => {
        console.log('[ResilientStudio] ConnectionManager.onDisconnect - cleaning up');
        // Handle disconnection
        setConnectionState('disconnected');
      },

      onReconnect: async () => {
        console.log('[ResilientStudio] ConnectionManager.onReconnect - re-establishing connection');
        // NOTE: Auto-rejoin is handled by ResilientStudioContext's own auto-rejoin logic
        // and HostView's auto-join. We don't need to call joinSession here to avoid
        // duplicate join attempts that trigger PublishingGuard conflicts.
        // The ConnectionManager just monitors the existing connection.
        console.log('[ResilientStudio] Skipping duplicate joinSession - handled by auto-rejoin logic');
      },
    };

    const connectionManager = new ConnectionManager(
      {
        sessionId,
        userId: currentUserIdRef.current,
        role: currentUserRoleRef.current,
        iceServers: [
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'stun:stun1.l.google.com:19302' },
        ],
        maxRetries: 5,
        initialRetryDelay: 1000,
        maxRetryDelay: 30000,
        healthCheckInterval: 5000,
        debug: true,
      },
      callbacks
    );

    // Setup event listeners
    connectionManager.on('state-changed', (transition: any) => {
      console.log(`[ResilientStudio] 🔄 State: ${transition.from} → ${transition.to}`);
      // Map CMConnectionState to ConnectionState if needed
      // For now, just log it
    });

    connectionManager.on('metrics', (metrics: ConnectionMetrics) => {
      setConnectionMetrics(metrics);
      // Map CMConnectionQuality to ConnectionQuality for UI
      const qualityMap: Record<CMConnectionQuality, ConnectionQuality> = {
        [CMConnectionQuality.EXCELLENT]: 'excellent',
        [CMConnectionQuality.GOOD]: 'good',
        [CMConnectionQuality.FAIR]: 'fair',
        [CMConnectionQuality.POOR]: 'poor',
        [CMConnectionQuality.OFFLINE]: 'poor',
      };
      setConnectionQuality(qualityMap[metrics.quality] || 'good');
    });

    connectionManager.on('reconnecting', (attempt: number) => {
      setIsReconnecting(true);
      setReconnectAttempt(attempt);
      console.log(`[ResilientStudio] 🔄 Reconnection attempt ${attempt}/${maxRetries}`);
    });

    connectionManager.on('reconnected', () => {
      setIsReconnecting(false);
      setReconnectAttempt(0);
      console.log('[ResilientStudio] ✅ Reconnected successfully');
    });

    connectionManager.on('max-retries-reached', () => {
      setIsReconnecting(false);
      console.error('[ResilientStudio] ❌ Max retries reached - connection failed');
    });

    connectionManager.on('quality-degraded', (metrics: ConnectionMetrics) => {
      console.warn('[ResilientStudio] ⚠️ Connection quality degraded:', metrics.quality);
      // Could show toast notification here
    });

    connectionManagerRef.current = connectionManager;

    // Start connection monitoring
    connectionManager.connect();

    return () => {
      console.log('[ResilientStudio] 🔌 Cleaning up ConnectionManager');
      connectionManager.destroy();
      connectionManagerRef.current = null;
    };
  }, [sessionId, currentUserIdRef.current, currentUserRoleRef.current, socket, isConnected, maxRetries]);

  /**
   * Join session with Discord-style instant joining
   * ARCHITECTURE: Decouple signaling from media transport
   * - Phase 1: Socket.IO signaling (instant ~50-100ms) → Show "connected"
   * - Phase 2: WebRTC media (background ~1-2s) → Audio/video flows when ready
   */
  const joinSession = useCallback(
    async (sessionId: string, userId: string, userName: string, role: StudioRole) => {
      // ✅ WEBRTC FIX: Wrap with ConnectionStateManager for idempotent joins
      // This prevents duplicate join attempts that cause "self-view disappears" bug
      return connectionStateManager.join(sessionId, userId, async (signal) => {
        if (!socket || !isConnected) {
          console.error('❌ [ResilientStudio] Socket not connected');
          throw new Error('Socket not connected');
        }

        console.log(`🎙️ [ResilientStudio] Joining session: ${sessionId} as ${role}`);

        // Store current user info to refs for quick reconnection
        currentUserIdRef.current = userId;
        currentUserNameRef.current = userName;
        currentUserRoleRef.current = role;
        console.log(`👤 [ResilientStudio] Set currentUser to: ${userName} (${role})`);

        // Set connecting state briefly
        setConnectionState('connecting');

        try {
          // ✅ WEBRTC FIX: Check if join was cancelled
          if (signal.aborted) {
            throw new Error('Join cancelled');
          }
        // ═══════════════════════════════════════════════════════════
        // PHASE 1: INSTANT SOCKET SIGNALING (~50-100ms)
        // Discord Pattern: Join via gateway FIRST, show connected immediately
        // ═══════════════════════════════════════════════════════════

        console.log('📡 [ResilientStudio] Phase 1: Socket signaling (instant join)');

        // Set sessionId immediately (needed for socket events)
        // ✅ FIX: Update both state and ref to avoid stale closures
        setSessionId(sessionId);
        sessionIdRef.current = sessionId;

        // Emit socket join (signaling layer - fast)
        socket.emit('join-studio', {
          studioId: sessionId,
          userId,
          userName,
          role,
          email: undefined,
          deviceInfo: {
            cameraId: mediaSettings?.selectedCamera,
            micId: mediaSettings?.selectedMicrophone,
            browser: navigator.userAgent,
            os: navigator.platform,
            userAgent: navigator.userAgent,
          },
          isMicOn: mediaSettings?.microphoneEnabled ?? true,
          isCameraOn: mediaSettings?.cameraEnabled ?? true,
          isScreenSharing: false,
        });

        // Request saved audio settings (for late joiners)
        socket.emit('request-audio-settings', { sessionId });

        // ✅ SHOW "CONNECTED" IMMEDIATELY (Discord pattern)
        // User is now visible to others, appears in participant list
        // WebRTC will establish in background
        setConnectionState('connected');

        // Save session for auto-rejoin
        const sessionData: StoredSessionData = {
          sessionId,
          userId,
          userName,
          role,
          timestamp: Date.now(),
        };
        localStorage.setItem(AUTO_REJOIN_STORAGE_KEY, JSON.stringify(sessionData));

        console.log('✅ [ResilientStudio] Phase 1 complete - User appears CONNECTED (~100ms)');

        // ═══════════════════════════════════════════════════════════
        // PHASE 1.5: INITIALIZE RECORDING SESSION
        // ✅ FIX: Initialize recording session for ALL participants (not just host)
        // This ensures participants can receive and process 'recording-started' events
        // ═══════════════════════════════════════════════════════════

        try {
          console.log('🎬 [ResilientStudio] Initializing recording session for participant');
          await recordingStartSession(sessionId);
          console.log('✅ [ResilientStudio] Recording session initialized - ready to receive recording events');
        } catch (error) {
          console.error('⚠️ [ResilientStudio] Failed to initialize recording session:', error);
          // Don't throw - recording is optional, let user join anyway
        }

        // ═══════════════════════════════════════════════════════════
        // PHASE 2: BACKGROUND WEBRTC MEDIA (~1-2s)
        // Discord Pattern: Establish media in background, don't block UI
        // ═══════════════════════════════════════════════════════════

        console.log('📡 [ResilientStudio] Phase 2: WebRTC media (background, non-blocking)');

        // Create MultiStreamManager
        const manager = new MultiStreamManager();
        multiStreamManagerRef.current = manager;

        // Get background effect from media settings
        const backgroundEffect = mediaSettings?.backgroundEffect || { type: 'none' as const };

        // Set media state immediately (optimistic)
        setIsCameraOn(mediaSettings?.cameraEnabled ?? true);
        setIsMicOn(mediaSettings?.microphoneEnabled ?? true);

        // Start WebRTC in BACKGROUND (non-blocking)
        manager.startCameraStream({
          sessionId,
          userId,
          userName,
          role,
          cameraDeviceId: mediaSettings?.selectedCamera,
          micDeviceId: mediaSettings?.selectedMicrophone,
          cameraEnabled: mediaSettings?.cameraEnabled ?? true,
          micEnabled: mediaSettings?.microphoneEnabled ?? true,
          backgroundEffect,
        }).then(() => {
          console.log('✅ [ResilientStudio] Phase 2 complete - WebRTC media flowing');

          // ✅ WEBRTC FIX: Atomic stream replacement (prevents stale stream references)
          const stream = manager.getCameraStream();
          if (stream) {
            // Stop old stream first (if exists)
            if (localStreamRef.current) {
              console.log('[ResilientStudio] Stopping old local stream tracks');
              localStreamRef.current.getTracks().forEach(track => track.stop());
            }

            // Create new stream with fresh tracks
            const newStream = new MediaStream(stream.getTracks());

            // Update ref first (synchronous)
            localStreamRef.current = newStream;

            // Update state (async, may batch)
            setLocalStream(newStream);

            console.log('✅ [ResilientStudio] Local preview stream ready (atomic update)');
          }

          // ✅ FIX: Set up stream replacement callback for reconnection scenarios
          // When WebRTC reconnects, this ensures VideoPlayer gets the new stream
          manager.onCameraStreamReplaced((newStream) => {
            console.log('🔄 [ResilientStudio] Camera stream replaced after reconnection - updating UI');

            // Stop old stream tracks (if exists)
            if (localStreamRef.current) {
              console.log('[ResilientStudio] Stopping old stream tracks before replacement');
              localStreamRef.current.getTracks().forEach(track => track.stop());
            }

            // Create fresh MediaStream to force React re-render
            const replacementStream = new MediaStream(newStream.getTracks());

            // Update ref first (synchronous)
            localStreamRef.current = replacementStream;

            // Update state (triggers VideoPlayer re-render)
            setLocalStream(replacementStream);

            console.log('✅ [ResilientStudio] Local stream replaced after reconnection:', {
              streamId: replacementStream.id,
              videoTracks: replacementStream.getVideoTracks().length,
              audioTracks: replacementStream.getAudioTracks().length,
            });
          });
        }).catch((error) => {
          console.error('❌ [ResilientStudio] WebRTC failed:', error);

          // ✅ WEBRTC FIX: Graceful error handling for abort errors
          if (error.message === 'Connection aborted') {
            // Expected during cleanup/reconnection - silent
            console.log('[ResilientStudio] Join cancelled (expected during reconnect)');
          } else {
            // Real error - clear broken state and potentially retry
            console.error('[ResilientStudio] WebRTC setup failed, clearing broken state');
            setLocalStream(null);
            localStreamRef.current = null;

            // WebRTC reconnection manager will handle automatic retry
            // User still appears "connected" via socket
          }
        });

        console.log('✅ [ResilientStudio] Joined session (socket connected, WebRTC establishing in background)');
        } catch (error) {
          console.error('❌ [ResilientStudio] Error joining session:', error);
          setConnectionState('disconnected');
          throw error;
        }
      }); // ← Close connectionStateManager.join()
    },
    [socket, isConnected, mediaSettings, recordingStartSession]
  );

  /**
   * Leave session (explicit leave - cannot rejoin without approval)
   */
  const leaveSession = useCallback(async () => {
    console.log('👋 [ResilientStudio] Leaving session');

    // ✅ FIX: End recording session to trigger upload for "after" mode
    // This ensures chunks are uploaded even when user leaves before host ends session
    try {
      await endRecordingSession();
      console.log('✅ [ResilientStudio] Recording session ended (upload triggered for "after" mode)');
    } catch (error) {
      console.error('❌ [ResilientStudio] Error ending recording session:', error);
    }

    // Stop all streams (camera + media)
    if (multiStreamManagerRef.current) {
      multiStreamManagerRef.current.stopAllStreams();
      multiStreamManagerRef.current = null;
    }

    // Stop all remote players
    playerManagersRef.current.forEach((player) => {
      player.stopPlaying();
    });
    playerManagersRef.current.clear();

    // Stop local stream
    if (localStream) {
      localStream.getTracks().forEach((track) => track.stop());
      setLocalStream(null);
    }

    // Notify backend
    if (socket && sessionId) {
      socket.emit('leave-studio', sessionId);
    }

    // Clear auto-rejoin data (user explicitly left - don't rejoin)
    localStorage.removeItem(AUTO_REJOIN_STORAGE_KEY);
    console.log('🗑️ [ResilientStudio] Cleared auto-rejoin data (explicit leave)');

    // Reset state
    setParticipants(new Map());
    setSessionId(null);
    sessionIdRef.current = null; // ✅ FIX: Clear ref as well
    setIsRecording(false);
    setConnectionState('disconnected');
  }, [socket, sessionId, localStream, endRecordingSession]);

  /**
   * Toggle camera
   */
  const toggleCamera = useCallback(async () => {
    if (multiStreamManagerRef.current) {
      const newState = !isCameraOn;

      try {
        await multiStreamManagerRef.current.toggleCamera(newState);
        setIsCameraOn(newState);

        // Refresh local stream to reflect new tracks
        // Retry up to 2 seconds to get the stream (should be available in ~100-200ms)
        let updatedStream = null;
        for (let attempt = 0; attempt < 40; attempt++) {
          updatedStream = multiStreamManagerRef.current.getCameraStream();
          if (updatedStream) {
            console.log(`✅ [ResilientStudio] Got stream after ${attempt * 50}ms`);
            break;
          }
          await new Promise(resolve => setTimeout(resolve, 50));
        }

        if (updatedStream) {
          // CRITICAL: Create new MediaStream object to force React re-render
          const newStream = new MediaStream(updatedStream.getTracks());
          console.log('🔄 [ResilientStudio] Got updated stream:', {
            oldStreamId: updatedStream.id,
            newStreamId: newStream.id,
            videoTracks: newStream.getVideoTracks().length,
            audioTracks: newStream.getAudioTracks().length,
            videoEnabled: newStream.getVideoTracks()[0]?.enabled,
            audioEnabled: newStream.getAudioTracks()[0]?.enabled,
          });
          setLocalStream(newStream);
          console.log('🔄 [ResilientStudio] Local stream refreshed after camera toggle');
        } else {
          console.error('❌ [ResilientStudio] Failed to get stream after 2 seconds');
          // Clear the stream if we're turning camera off
          if (!newState) {
            setLocalStream(null);
          }
        }

        // Notify backend
        if (socket && sessionId) {
          socket.emit('camera-state-changed', { sessionId, isCameraOn: newState });
        }

        console.log(`✅ [ResilientStudio] Camera toggled to ${newState ? 'ON' : 'OFF'}`);
      } catch (error) {
        console.error('❌ [ResilientStudio] Failed to toggle camera:', error);
      }
    }
  }, [isCameraOn, socket, sessionId]);

  /**
   * Toggle microphone
   */
  const toggleMic = useCallback(async () => {
    if (multiStreamManagerRef.current) {
      const newState = !isMicOn;

      try {
        await multiStreamManagerRef.current.toggleMicrophone(newState);
        setIsMicOn(newState);

        // Refresh local stream to reflect new tracks
        // Retry up to 2 seconds to get the stream (should be available in ~100-200ms)
        let updatedStream = null;
        for (let attempt = 0; attempt < 40; attempt++) {
          updatedStream = multiStreamManagerRef.current.getCameraStream();
          if (updatedStream) {
            console.log(`✅ [ResilientStudio] Got stream after ${attempt * 50}ms`);
            break;
          }
          await new Promise(resolve => setTimeout(resolve, 50));
        }

        if (updatedStream) {
          // CRITICAL: Create new MediaStream object to force React re-render
          const newStream = new MediaStream(updatedStream.getTracks());
          console.log('🔄 [ResilientStudio] Got updated stream:', {
            oldStreamId: updatedStream.id,
            newStreamId: newStream.id,
            videoTracks: newStream.getVideoTracks().length,
            audioTracks: newStream.getAudioTracks().length,
            videoEnabled: newStream.getVideoTracks()[0]?.enabled,
            audioEnabled: newStream.getAudioTracks()[0]?.enabled,
          });
          setLocalStream(newStream);
          console.log('🔄 [ResilientStudio] Local stream refreshed after microphone toggle');
        } else {
          console.error('❌ [ResilientStudio] Failed to get stream after 2 seconds');
          // Clear the stream if we're turning mic off
          if (!newState) {
            setLocalStream(null);
          }
        }

        // Notify backend
        if (socket && sessionId) {
          socket.emit('mic-state-changed', { sessionId, isMicOn: newState });
        }

        console.log(`✅ [ResilientStudio] Microphone toggled to ${newState ? 'ON' : 'OFF'}`);
      } catch (error) {
        console.error('❌ [ResilientStudio] Failed to toggle microphone:', error);
      }
    }
  }, [isMicOn, socket, sessionId]);

  /**
   * Start screen sharing
   */
  // ✅ FIX #4.6: Return stream to prevent race condition
  // Caller can use returned stream immediately instead of waiting for state update
  const startScreenShare = useCallback(async (screenStream: MediaStream): Promise<MediaStream> => {
    if (!multiStreamManagerRef.current) {
      throw new Error('Stream manager not initialized');
    }

    try {
      console.log('🖥️ [ResilientStudio] Starting screen share stream...');

      // Start streaming the screen to MediaMTX
      await multiStreamManagerRef.current.startScreenStream(screenStream);

      // 🔧 FIX: Store local screen stream for recording
      setLocalScreenStream(screenStream);
      setIsScreenSharing(true);
      console.log('✅ [ResilientStudio] Screen share started successfully');

      // Notify other participants that screen share has started
      if (socket && sessionId) {
        socket.emit('screen-share-started', { sessionId });
        console.log('📢 [ResilientStudio] Notified participants: screen share started');
      }

      // ✅ FIX #4.6: Return stream for immediate use (avoids React state batching delay)
      return screenStream;
    } catch (error) {
      console.error('❌ [ResilientStudio] Failed to start screen share:', error);
      throw error;
    }
  }, [socket, sessionId]);

  /**
   * Stop screen sharing
   */
  const stopScreenShare = useCallback(() => {
    if (!multiStreamManagerRef.current) {
      console.warn('⚠️ [ResilientStudio] Stream manager not initialized');
      return;
    }

    console.log('🛑 [ResilientStudio] Stopping screen share stream...');
    multiStreamManagerRef.current.stopScreenStream();

    // 🔧 FIX: Clear local screen stream
    setLocalScreenStream(null);
    setIsScreenSharing(false);
    console.log('✅ [ResilientStudio] Screen share stopped');

    // Notify other participants that screen share has stopped
    if (socket && sessionId) {
      socket.emit('screen-share-stopped', { sessionId });
      console.log('📢 [ResilientStudio] Notified participants: screen share stopped');
    }
  }, [socket, sessionId]);

  /**
   * Toggle screen share
   */
  const toggleScreenShare = useCallback(() => {
    // TODO: Implement screen sharing toggle
    console.log('🖥️ [ResilientStudio] Screen share toggle not yet implemented - use startScreenShare/stopScreenShare');
  }, []);

  /**
   * Toggle raise hand
   */
  const toggleRaiseHand = useCallback(() => {
    const newState = !hasRaisedHand;
    setHasRaisedHand(newState);

    // Notify backend
    if (socket && sessionId) {
      socket.emit('raise-hand-changed', { sessionId, hasRaisedHand: newState });
      console.log(`✋ [ResilientStudio] ${newState ? 'Raised' : 'Lowered'} hand`);
    }
  }, [hasRaisedHand, socket, sessionId]);

  /**
   * Send emoji reaction
   */
  const sendReaction = useCallback((emoji: string) => {
    if (socket && sessionId) {
      socket.emit('send-reaction', {
        sessionId,
        emoji,
        socketId: socket.id
      });
      console.log(`😊 [ResilientStudio] Sent reaction: ${emoji}`);
    }
  }, [socket, sessionId]);

  /**
   * Start recording
   */
  const startRecording = useCallback(() => {
    if (socket && sessionId) {
      socket.emit('start-recording', { sessionId });
    }
  }, [socket, sessionId]);

  /**
   * Stop recording
   */
  const stopRecording = useCallback(() => {
    if (socket && sessionId) {
      socket.emit('stop-recording', { sessionId });
    }
  }, [socket, sessionId]);

  /**
   * Update layout
   */
  const updateLayout = useCallback(
    (newLayout: LayoutType) => {
      if (socket && sessionId) {
        socket.emit('update-layout', { sessionId, layout: newLayout });
      }
    },
    [socket, sessionId]
  );

  /**
   * Mute participant (host only)
   */
  const muteParticipant = useCallback(
    (socketId: string, type: 'audio' | 'video') => {
      if (socket && sessionId) {
        socket.emit('mute-participant', { sessionId, targetSocketId: socketId, type });
      }
    },
    [socket, sessionId]
  );

  /**
   * Update audio source volume (host only) - NEW sourceId-based control
   */
  const updateSourceVolume = useCallback(
    (sourceId: string, volume: number, sourceType?: string, sourceName?: string) => {
      if (socket && sessionId) {
        console.log(`🎚️ [ResilientStudio] Updating volume for source ${sourceId}: ${volume}%`);
        socket.emit('update-audio-settings', {
          sessionId,
          sourceId, // New format
          sourceType,
          sourceName,
          settings: {
            volume,
            muted: globalAudioSettings.get(sourceId)?.muted || false,
          },
        });
      }
    },
    [socket, sessionId, globalAudioSettings]
  );

  /**
   * Toggle audio source mute (host only) - NEW sourceId-based control
   */
  const toggleSourceMute = useCallback(
    (sourceId: string, sourceType?: string, sourceName?: string) => {
      if (socket && sessionId) {
        const currentSettings = globalAudioSettings.get(sourceId) || { volume: 100, muted: false };
        const newMutedState = !currentSettings.muted;
        console.log(`🎚️ [ResilientStudio] Toggling mute for source ${sourceId}: ${newMutedState}`);
        socket.emit('update-audio-settings', {
          sessionId,
          sourceId, // New format
          sourceType,
          sourceName,
          settings: {
            volume: currentSettings.volume,
            muted: newMutedState,
          },
        });
      }
    },
    [socket, sessionId, globalAudioSettings]
  );

  /**
   * Update participant volume (host only) - LEGACY userId-based control
   * For backward compatibility: constructs sourceId as 'userId-camera' or uses existing suffix
   */
  const updateParticipantVolume = useCallback(
    (userId: string, volume: number) => {
      // ✅ FIX: Check if userId already has a suffix (-screen, -camera, etc.)
      const sourceId = userId.includes('-screen') || userId.includes('-camera') || userId.includes('-source')
        ? userId // Already has suffix (e.g., 'userId-screen')
        : `${userId}-camera`; // Add -camera suffix for regular participants

      const sourceType = userId.includes('-screen') ? 'screen' : 'camera';
      const sourceName = userId.includes('-screen') ? 'Screen Share' : 'Camera/Mic';

      console.log('🎚️ [ResilientStudio] updateParticipantVolume called:', {
        inputUserId: userId,
        constructedSourceId: sourceId,
        sourceType,
        volume,
      });
      updateSourceVolume(sourceId, volume, sourceType, sourceName);
    },
    [updateSourceVolume]
  );

  /**
   * Toggle participant mute (host only) - LEGACY userId-based control
   * For backward compatibility: constructs sourceId as 'userId-camera' or uses existing suffix
   */
  const toggleParticipantMute = useCallback(
    (userId: string) => {
      // ✅ FIX: Check if userId already has a suffix (-screen, -camera, etc.)
      const sourceId = userId.includes('-screen') || userId.includes('-camera') || userId.includes('-source')
        ? userId // Already has suffix (e.g., 'userId-screen')
        : `${userId}-camera`; // Add -camera suffix for regular participants

      const sourceType = userId.includes('-screen') ? 'screen' : 'camera';
      const sourceName = userId.includes('-screen') ? 'Screen Share' : 'Camera/Mic';

      toggleSourceMute(sourceId, sourceType, sourceName);
    },
    [toggleSourceMute]
  );

  /**
   * Manual reconnection trigger (no-op for now, per-stream reconnection handled by MultiStreamManager)
   */
  const manualReconnect = useCallback(async () => {
    console.log('🔄 [ResilientStudio] Manual reconnection not yet implemented for multi-stream');
  }, []);

  /**
   * Start streaming media audio (start separate media stream)
   * IMPORTANT: Audio element MUST be playing before calling this
   */
  const startMediaAudioStream = useCallback(async (audioElement: HTMLAudioElement) => {
    try {
      console.log('🎵 [ResilientStudio] Starting media audio stream...', {
        paused: audioElement.paused,
        readyState: audioElement.readyState,
        currentTime: audioElement.currentTime,
      });

      if (!multiStreamManagerRef.current) {
        console.error('❌ [ResilientStudio] No MultiStreamManager!');
        return;
      }

      if (!(audioElement as any).captureStream) {
        console.error('❌ [ResilientStudio] captureStream not supported on this browser!');
        return;
      }

      // CRITICAL: Audio MUST be playing before captureStream, otherwise MediaMTX gets no tracks
      if (audioElement.paused) {
        console.error('❌ [ResilientStudio] Audio is paused! Must be playing before capturing stream');
        return;
      }

      const capturedStream = (audioElement as any).captureStream() as MediaStream;
      const mediaTrack = capturedStream.getAudioTracks()[0];

      if (!mediaTrack) {
        console.error('❌ [ResilientStudio] No audio track in captured stream!');
        return;
      }

      console.log('🎵 [ResilientStudio] Captured audio track:', {
        id: mediaTrack.id,
        label: mediaTrack.label,
        readyState: mediaTrack.readyState,
        enabled: mediaTrack.enabled,
      });

      await multiStreamManagerRef.current.startMediaStream(mediaTrack);
      console.log('✅ [ResilientStudio] Media stream started');

      // Notify other participants that media streaming has started
      if (socket && sessionId) {
        socket.emit('media-stream-started', { sessionId });
        console.log('📢 [ResilientStudio] Notified participants: media stream started');
      }
    } catch (error) {
      console.error('❌ [ResilientStudio] Error starting media audio stream:', error);
    }
  }, [socket, sessionId]);

  /**
   * Stop streaming media audio (stop separate media stream)
   */
  const stopMediaAudioStream = useCallback(async () => {
    if (multiStreamManagerRef.current) {
      console.log('🎵 [ResilientStudio] Stopping media audio stream');
      multiStreamManagerRef.current.stopMediaStream();

      // Notify other participants that media streaming has stopped
      if (socket && sessionId) {
        socket.emit('media-stream-stopped', { sessionId });
        console.log('📢 [ResilientStudio] Notified participants: media stream stopped');
      }
    }
  }, [socket, sessionId]);

  /**
   * Start additional source (HDMI, external camera, etc.)
   */
  const startAdditionalSource = useCallback(async (sourceId: string, sourceName: string, stream: MediaStream, sourceType: 'video' | 'audio'): Promise<void> => {
    if (!sessionId || !currentUserIdRef.current) {
      throw new Error('Must be in a session to start additional source');
    }

    try {
      console.log(`📹 [ResilientStudio] Starting additional source: ${sourceName} (${sourceType})`);

      // Extract video and audio tracks
      const videoTrack = stream.getVideoTracks()[0];
      const audioTrack = stream.getAudioTracks()[0];

      console.log(`📹 [ResilientStudio] Source tracks:`, {
        video: videoTrack?.label || 'none',
        audio: audioTrack?.label || 'none',
      });

      // Create stream config for additional source
      const streamConfig = {
        sessionId,
        userId: currentUserIdRef.current,
        userName: sourceName,
        streamType: `source_${sourceId}`, // Unique stream type for this source
        cameraEnabled: false,
        micEnabled: false,
        sourceVideoTrack: videoTrack,
        sourceAudioTrack: audioTrack,
      };

      // Create reconnection manager for this source
      const manager = new WebRTCReconnectionManager();

      // Set up callbacks
      manager.onStateChange((state) => {
        console.log(`📹 [ResilientStudio] Source ${sourceName} state: ${state}`);
      });

      // ✅ FIX #3: Handle stream replacement after reconnection
      manager.onStreamReplaced((newStream) => {
        console.log(`🔄 [ResilientStudio] Source ${sourceName} stream replaced after reconnection`);

        // Determine stream type for recorder
        let recorderStreamType: 'camera' | 'screen' | 'audio';
        if (sourceType === 'screen') {
          recorderStreamType = 'screen';
        } else if (sourceType === 'audio') {
          recorderStreamType = 'audio';
        } else {
          recorderStreamType = 'camera';
        }

        // Notify recording context to replace the stream in the recorder
        if (replaceRecorderStream) {
          replaceRecorderStream(recorderStreamType, newStream);
          console.log(`✅ [ResilientStudio] Notified recording context to replace ${recorderStreamType} stream`);
        }
      });

      // Start publishing
      await manager.startPublishing(streamConfig);

      // Store manager
      additionalSourcePublishersRef.current.set(sourceId, manager);

      console.log(`✅ [ResilientStudio] Additional source started: ${sourceName}`);

      // Notify other participants that additional source has been added
      if (socket && sessionId) {
        socket.emit('additional-source-added', { sessionId, sourceId, sourceName, sourceType });
        console.log(`📢 [ResilientStudio] Notified participants: additional source added (${sourceName}, ${sourceType})`);
      }
    } catch (error) {
      console.error(`❌ [ResilientStudio] Failed to start additional source:`, error);
      throw error;
    }
  }, [socket, sessionId]);

  /**
   * Stop additional source
   */
  const stopAdditionalSource = useCallback((sourceId: string) => {
    const manager = additionalSourcePublishersRef.current.get(sourceId);
    if (manager) {
      console.log(`🛑 [ResilientStudio] Stopping additional source: ${sourceId}`);
      manager.stopPublishing();
      additionalSourcePublishersRef.current.delete(sourceId);

      // Notify other participants that additional source has been removed
      if (socket && sessionId) {
        socket.emit('additional-source-removed', { sessionId, sourceId });
        console.log(`📢 [ResilientStudio] Notified participants: additional source removed (${sourceId})`);
      }
    }
  }, [socket, sessionId]);

  /**
   * Socket event handlers
   */
  useEffect(() => {
    if (!socket) return;

    /**
     * Helper: Create WHEP camera player for a participant
     * Called when: 1) Participant joins with media, 2) Participant enables camera/mic later
     */
    const createCameraPlayer = (socketId: string, userId: string, userName: string) => {
      // ✅ FIX: Use sessionIdRef to avoid stale closure issues
      const currentSessionId = sessionIdRef.current;

      if (!currentSessionId) {
        console.error('❌ [ResilientStudio] No sessionId, cannot create camera player');
        return;
      }

      const cameraKey = `${socketId}_camera`;

      // Check if player already exists
      if (playerManagersRef.current.has(cameraKey)) {
        console.log(`⚠️ [ResilientStudio] Camera player already exists for ${socketId}`);
        return;
      }

      console.log(`🎬 [ResilientStudio] Creating camera player for ${userName}:`, {
        socketId,
        userId,
        streamPath: `studio_${currentSessionId}_${userId}_camera`,
      });

      // Create camera stream player (video + mic)
      const cameraStreamPath = `studio_${currentSessionId}_${userId}_camera`;
      const cameraPlayer = new WebRTCPlayerWithReconnection(cameraStreamPath);

      cameraPlayer.onStream((stream) => {
        console.log(`📹 [ResilientStudio] Received camera stream for ${userName}:`, {
          socketId,
          streamId: stream.id,
          tracks: stream.getTracks().length,
          videoTracks: stream.getVideoTracks().length,
          audioTracks: stream.getAudioTracks().length,
        });

        // ✅ FIX: Retry logic to handle race condition where stream arrives before participant is added
        const updateStreamWithRetry = (retryCount = 0) => {
          setParticipants((prev) => {
            const updated = new Map(prev);
            const existing = updated.get(socketId);
            if (existing) {
              // ✅ FIX: Update connectionState to 'connected' when stream arrives
              console.log(`✅ [ResilientStudio] Setting stream and connectionState='connected' for ${userName}`);
              updated.set(socketId, {
                ...existing,
                cameraStream: stream,
                stream: stream,
                connectionState: 'connected',
                reconnectingSince: undefined, // ✅ Clear reconnection timestamp
              });
              return updated;
            } else {
              // ✅ FIX: Race condition - participant not in map yet
              if (retryCount < 20) { // Max 20 retries = 10 seconds
                console.warn(`⚠️ [ResilientStudio] Stream arrived but participant ${socketId} not in map yet! Retry ${retryCount + 1}/20`);
                setTimeout(() => updateStreamWithRetry(retryCount + 1), 500);
              } else {
                console.error(`❌ [ResilientStudio] Failed to find participant ${socketId} after 20 retries. Stream lost.`);
              }
              return prev; // Don't update if participant not found
            }
          });
        };

        updateStreamWithRetry();
      });

      // Start playing with graceful error handling
      cameraPlayer.startPlaying().catch((err) => {
        // Handle expected errors gracefully
        if (err.message?.includes('404') ||
            err.message?.includes('stream not found') ||
            err.message?.includes('not available') ||
            err.message?.includes('Connection aborted') ||
            err.message?.includes('operation was aborted')) {
          console.log(`⏳ [ResilientStudio] Stream not ready yet for ${userName} (${err.message}), will retry automatically`);
        } else {
          console.error(`❌ [ResilientStudio] Unexpected error playing camera stream for ${socketId}:`, err);
        }
      });

      playerManagersRef.current.set(cameraKey, cameraPlayer);
      console.log(`✅ [ResilientStudio] Camera player added for: ${userName}`);

      // ✅ FIX: Set timeout to mark as 'connected' even if stream doesn't arrive
      // This prevents participants from being stuck in 'connecting' state forever
      // Timeout: 15 seconds (enough time for WebRTC to establish, but not forever)
      setTimeout(() => {
        setParticipants((prev) => {
          const updated = new Map(prev);
          const existing = updated.get(socketId);
          if (existing && existing.connectionState === 'connecting') {
            console.warn(`⏱️ [ResilientStudio] Timeout: Participant ${userName} still connecting after 15s, forcing 'connected' state`);
            updated.set(socketId, {
              ...existing,
              connectionState: 'connected',
            });
          }
          return updated;
        });
      }, 15000); // 15 second timeout
    };

    // Handle existing participants
    const handleExistingParticipants = (existingParticipants: any[]) => {
      console.log('👥 [ResilientStudio] Existing participants:', existingParticipants);
      console.log('👤 [ResilientStudio] My socketId:', socket.id, 'My userId:', currentUserIdRef.current);
      console.log('📊 [ResilientStudio] Detailed participant state:', existingParticipants.map(p => ({
        name: p.userName,
        userId: p.userId,
        socketId: p.socketId,
        isCameraOn: p.isCameraOn,
        isMicOn: p.isMicOn,
        isScreenSharing: p.isScreenSharing,
        additionalSources: p.additionalSources?.length || 0,
      })));

      setParticipants((prev) => {
        const newMap = new Map(prev);

        existingParticipants.forEach((p) => {
          console.log('🔍 [ResilientStudio] Processing participant:', {
            name: p.userName,
            userId: p.userId,
            socketId: p.socketId,
            role: p.role,
            isCameraOn: p.isCameraOn,
            isMicOn: p.isMicOn,
            isScreenSharing: p.isScreenSharing,
          });

          // Skip if this is ourselves - check both socketId AND userId for extra safety
          if (p.socketId === socket.id || p.userId === currentUserIdRef.current) {
            console.log('⚠️ [ResilientStudio] Ignoring self in existing-participants:', {
              matchedSocketId: p.socketId === socket.id,
              matchedUserId: p.userId === currentUserIdRef.current,
              theirSocketId: p.socketId,
              ourSocketId: socket.id,
              theirUserId: p.userId,
              ourUserId: currentUserIdRef.current,
            });
            return;
          }

          console.log('✅ [ResilientStudio] Will create player for:', {
            name: p.userName,
            userId: p.userId,
            streamPath: `studio_${sessionId}_${p.userId}`,
          });

          // Check if participant with same userId already exists
          const existingEntry = Array.from(newMap.entries()).find(([_, existing]) => existing.userId === p.userId);

          if (existingEntry) {
            const [oldSocketId] = existingEntry;
            console.log('🔄 [ResilientStudio] Updating existing participant:', {
              userId: p.userId,
              oldSocketId,
              newSocketId: p.socketId,
            });

            // Stop and delete all old players (camera, media, screen)
            const oldCameraKey = `${oldSocketId}_camera`;
            const oldMediaKey = `${oldSocketId}_media`;
            const oldScreenKey = `${oldSocketId}_screen`;

            const oldCameraPlayer = playerManagersRef.current.get(oldCameraKey);
            if (oldCameraPlayer) {
              console.log(`🛑 [ResilientStudio] Stopping old camera player for ${p.userName}`);
              oldCameraPlayer.stopPlaying();
              playerManagersRef.current.delete(oldCameraKey);
            }

            const oldMediaPlayer = playerManagersRef.current.get(oldMediaKey);
            if (oldMediaPlayer) {
              console.log(`🛑 [ResilientStudio] Stopping old media player for ${p.userName}`);
              oldMediaPlayer.stopPlaying();
              playerManagersRef.current.delete(oldMediaKey);
            }

            const oldScreenPlayer = playerManagersRef.current.get(oldScreenKey);
            if (oldScreenPlayer) {
              console.log(`🛑 [ResilientStudio] Stopping old screen player for ${p.userName}`);
              oldScreenPlayer.stopPlaying();
              playerManagersRef.current.delete(oldScreenKey);
            }

            // Remove old entry
            newMap.delete(oldSocketId);
          }

          const participant: ResilientParticipant = {
            socketId: p.socketId,
            participantId: p.participantId,
            userId: p.userId,
            userName: p.userName,
            role: p.role,
            stream: null,
            cameraStream: null,
            mediaStream: null,
            screenStream: null,
            isCameraOn: p.isCameraOn,
            isMicOn: p.isMicOn,
            isScreenSharing: p.isScreenSharing || false, // Use backend screen sharing state
            hasRaisedHand: false,
            connectionQuality: 'good',
            // FIX: Set to 'connecting' initially, will change to 'connected' when stream arrives
            // If they have no media (camera/mic off), set to 'connected' immediately
            connectionState: (p.isCameraOn || p.isMicOn) ? 'connecting' : 'connected',
            streamPath: `studio_${sessionId}_${p.userId}_camera`, // Update to camera stream path
          };

          newMap.set(p.socketId, participant);

          // Start playing their streams ONLY if they have camera OR mic enabled
          const hasMedia = p.isCameraOn || p.isMicOn;

          if (hasMedia) {
            console.log(`🎬 [ResilientStudio] Existing participant ${p.userName} has media - creating WHEP player:`, {
              socketId: p.socketId,
              userId: p.userId,
              isCameraOn: p.isCameraOn,
              isMicOn: p.isMicOn,
            });
            createCameraPlayer(p.socketId, p.userId, p.userName);
          } else {
            console.log(`⏳ [ResilientStudio] Existing participant ${p.userName} has no media - WHEP player deferred`, {
              socketId: p.socketId,
              isCameraOn: p.isCameraOn,
              isMicOn: p.isMicOn,
            });
          }

          // 2. Create screen stream player if participant is already screen sharing (for late joiners)
          if (p.isScreenSharing) {
            console.log(`🖥️ [ResilientStudio] Participant ${p.userName} has isScreenSharing=true, will create screen player`);
            const screenKey = `${p.socketId}_screen`;

            // Check if screen player already exists
            if (!playerManagersRef.current.has(screenKey)) {
              console.log(`🖥️ [ResilientStudio] Screen player doesn't exist yet, creating for ${p.userName}`);

              // ✅ FIX: Use sessionIdRef to avoid stale closure
              const currentSessionId = sessionIdRef.current;
              if (!currentSessionId) {
                console.error('❌ [ResilientStudio] No sessionId, cannot create screen player');
                console.error('❌ [ResilientStudio] sessionIdRef.current:', sessionIdRef.current);
                console.error('❌ [ResilientStudio] sessionId state:', sessionId);
                return;
              }

              const screenStreamPath = `studio_${currentSessionId}_${p.userId}_screen`;
              console.log(`🖥️ [ResilientStudio] Creating screen WHEP player with path: ${screenStreamPath}`);
              const screenPlayer = new WebRTCPlayerWithReconnection(screenStreamPath);

              screenPlayer.onStream((stream) => {
                console.log(`🖥️ [ResilientStudio] Received screen stream for ${p.userName}:`, {
                  socketId: p.socketId,
                  userName: p.userName,
                  streamId: stream.id,
                  videoTracks: stream.getVideoTracks().length,
                  audioTracks: stream.getAudioTracks().length,
                });
                setParticipants((prev) => {
                  const updated = new Map(prev);
                  const existing = updated.get(p.socketId);
                  console.log(`🔍 [ResilientStudio] Setting screen stream for ${p.socketId}:`, {
                    existingParticipant: !!existing,
                    existingScreenStream: !!existing?.screenStream,
                    newStreamId: stream.id,
                  });
                  if (existing) {
                    updated.set(p.socketId, { ...existing, screenStream: stream, isScreenSharing: true });
                    console.log(`✅ [ResilientStudio] Screen stream SET in participant map for ${p.userName}`);
                  } else {
                    console.error(`❌ [ResilientStudio] Participant ${p.socketId} not found in map! Cannot set screen stream.`);
                  }
                  return updated;
                });
              });

              screenPlayer.startPlaying().catch((err) => {
                // ✅ FIX: Handle expected errors gracefully (including connection aborted)
                if (err.message?.includes('404') ||
                    err.message?.includes('stream not found') ||
                    err.message?.includes('not available') ||
                    err.message?.includes('Connection aborted') ||
                    err.message?.includes('operation was aborted')) {
                  console.log(`⏳ [ResilientStudio] Screen stream not ready yet (${err.message}), will retry automatically`);
                } else {
                  console.error(`❌ [ResilientStudio] Unexpected error playing screen stream for ${p.socketId}:`, err);
                }
              });

              playerManagersRef.current.set(screenKey, screenPlayer);
              console.log(`✅ [ResilientStudio] Screen player added for:`, p.socketId);
            } else {
              console.log(`⚠️ [ResilientStudio] Screen player already exists for ${p.userName}, skipping creation`);
            }
          } else {
            console.log(`ℹ️ [ResilientStudio] Participant ${p.userName} is NOT screen sharing (isScreenSharing: ${p.isScreenSharing})`);
          }

          // 3. Create WHEP players for additional sources (if any)
          if (p.additionalSources && p.additionalSources.length > 0) {
            console.log(`📹 [ResilientStudio] Participant ${p.userName} has ${p.additionalSources.length} additional sources`);

            // ✅ FIX: Use sessionIdRef to avoid stale closure
            const currentSessionId = sessionIdRef.current;
            if (!currentSessionId) {
              console.error('❌ [ResilientStudio] No sessionId, cannot create additional source players');
              return;
            }

            p.additionalSources.forEach((source: any) => {
              const sourceKey = `${p.socketId}_source_${source.sourceId}`;

              // Check if source player already exists
              if (!playerManagersRef.current.has(sourceKey)) {
                console.log(`🎬 [ResilientStudio] Creating WHEP player for additional source: ${source.sourceName}`);

                const sourceStreamPath = `studio_${currentSessionId}_${p.userId}_source_${source.sourceId}`;
                const sourcePlayer = new WebRTCPlayerWithReconnection(sourceStreamPath);

                sourcePlayer.onStream((stream) => {
                  console.log(`📹 [ResilientStudio] Received additional source stream: ${source.sourceName}`);

                  // Add to remote additional sources state
                  setRemoteAdditionalSources((prev) => {
                    const newMap = new Map(prev);
                    newMap.set(sourceKey, {
                      id: source.sourceId,
                      socketId: p.socketId,
                      userId: p.userId,
                      name: source.sourceName,
                      type: source.sourceType,
                      stream: stream,
                    });
                    return newMap;
                  });
                });

                sourcePlayer.startPlaying().catch((err) => {
                  console.error(`❌ [ResilientStudio] Error playing additional source ${source.sourceName}:`, err);
                });

                playerManagersRef.current.set(sourceKey, sourcePlayer);
                console.log(`✅ [ResilientStudio] Additional source player added:`, source.sourceName);
              }
            });
          }

          // 4. Media stream player will be created later when host starts streaming
          // (via 'media-stream-started' socket event)
        });

        // 🔍 DEBUG: Log final participant map state
        console.log(`📋 [ResilientStudio] Final participant map after processing existing-participants:`, {
          totalParticipants: newMap.size,
          participants: Array.from(newMap.entries()).map(([socketId, p]) => ({
            socketId,
            userName: p.userName,
            isCameraOn: p.isCameraOn,
            isMicOn: p.isMicOn,
            isScreenSharing: p.isScreenSharing,
            hasScreenStream: !!p.screenStream,
            hasCameraStream: !!p.stream,
          })),
        });

        return newMap;
      });
    };

    // Handle participant joined
    const handleParticipantJoined = (p: any) => {
      console.log('👋 [ResilientStudio] Participant joined:', p);
      console.log('👤 [ResilientStudio] My socketId:', socket.id, 'My userId:', currentUserIdRef.current);

      // Skip if this is ourselves - check both socketId AND userId for extra safety
      if (p.socketId === socket.id || p.userId === currentUserIdRef.current) {
        console.log('⚠️ [ResilientStudio] Ignoring self in participant-joined event:', {
          matchedSocketId: p.socketId === socket.id,
          matchedUserId: p.userId === currentUserIdRef.current,
          theirSocketId: p.socketId,
          ourSocketId: socket.id,
          theirUserId: p.userId,
          ourUserId: currentUserIdRef.current,
        });
        return;
      }

      console.log('✅ [ResilientStudio] Will create player for joined participant:', {
        name: p.userName,
        userId: p.userId,
        socketId: p.socketId,
        streamPath: `studio_${sessionId}_${p.userId}`,
      });

      // Check if participant with same userId already exists (handle refresh/reconnect)
      setParticipants((prev) => {
        // Find existing participant with same userId
        const existingEntry = Array.from(prev.entries()).find(([_, existing]) => existing.userId === p.userId);

        if (existingEntry) {
          const [oldSocketId, existingParticipant] = existingEntry;
          console.log('🔄 [ResilientStudio] Participant reconnected with new socketId:', {
            userId: p.userId,
            oldSocketId,
            newSocketId: p.socketId,
            name: p.userName,
          });

          // Stop old players if they exist (camera + media + screen)
          const oldCameraKey = `${oldSocketId}_camera`;
          const oldMediaKey = `${oldSocketId}_media`;
          const oldScreenKey = `${oldSocketId}_screen`;

          const oldCameraPlayer = playerManagersRef.current.get(oldCameraKey);
          if (oldCameraPlayer) {
            console.log('🛑 [ResilientStudio] Stopping old camera player for:', oldSocketId);
            oldCameraPlayer.stopPlaying();
            playerManagersRef.current.delete(oldCameraKey);
          }

          const oldMediaPlayer = playerManagersRef.current.get(oldMediaKey);
          if (oldMediaPlayer) {
            console.log('🛑 [ResilientStudio] Stopping old media player for:', oldSocketId);
            oldMediaPlayer.stopPlaying();
            playerManagersRef.current.delete(oldMediaKey);
          }

          const oldScreenPlayer = playerManagersRef.current.get(oldScreenKey);
          if (oldScreenPlayer) {
            console.log('🛑 [ResilientStudio] Stopping old screen player for:', oldSocketId);
            oldScreenPlayer.stopPlaying();
            playerManagersRef.current.delete(oldScreenKey);
          }

          // Remove old entry
          const newMap = new Map(prev);
          newMap.delete(oldSocketId);

          // Add with new socketId
          const updatedParticipant: ResilientParticipant = {
            ...existingParticipant,
            socketId: p.socketId,
            participantId: p.participantId,
            userName: p.userName,
            isCameraOn: p.isCameraOn,
            isMicOn: p.isMicOn,
            // Preserve screen sharing state OR use backend value if provided
            isScreenSharing: p.isScreenSharing !== undefined ? p.isScreenSharing : existingParticipant.isScreenSharing,
            // Clear old streams - they will be re-established with new socketId
            cameraStream: null,
            mediaStream: null,
            screenStream: null,
            // FIX: Set to 'connecting' if they have media, will change to 'connected' when stream arrives
            connectionState: (p.isCameraOn || p.isMicOn) ? 'connecting' : 'connected',
            reconnectingSince: undefined, // Clear reconnection timestamp
            streamPath: `studio_${sessionId}_${p.userId}_camera`, // Update to camera stream path
          };

          newMap.set(p.socketId, updatedParticipant);

          // ✅ FIX: Re-create screen player if participant was screen sharing
          if (updatedParticipant.isScreenSharing && sessionId) {
            console.log(`🖥️ [ResilientStudio] Participant ${p.userName} was screen sharing, re-creating screen player with new socketId`);

            // ✅ FIX: Use sessionIdRef to avoid stale closure
            const currentSessionId = sessionIdRef.current;
            if (!currentSessionId) {
              console.error('❌ [ResilientStudio] No sessionId, cannot create screen player');
              return;
            }

            const newScreenKey = `${p.socketId}_screen`;
            const screenStreamPath = `studio_${currentSessionId}_${p.userId}_screen`;
            const screenPlayer = new WebRTCPlayerWithReconnection(screenStreamPath);

            screenPlayer.onStream((stream) => {
              console.log(`🖥️ [ResilientStudio] Received re-established screen stream for ${p.userName}:`, {
                socketId: p.socketId,
                streamId: stream.id,
                videoTracks: stream.getVideoTracks().length,
                audioTracks: stream.getAudioTracks().length,
              });
              setParticipants((prev) => {
                const updated = new Map(prev);
                const existing = updated.get(p.socketId);
                if (existing) {
                  updated.set(p.socketId, { ...existing, screenStream: stream, isScreenSharing: true });
                }
                return updated;
              });
            });

            screenPlayer.startPlaying().catch((err) => {
              // ✅ FIX: Handle expected errors gracefully (including connection aborted)
              if (err.message?.includes('404') ||
                  err.message?.includes('stream not found') ||
                  err.message?.includes('not available') ||
                  err.message?.includes('Connection aborted') ||
                  err.message?.includes('operation was aborted')) {
                console.log(`⏳ [ResilientStudio] Screen stream not ready yet (${err.message}), will retry automatically`);
              } else {
                console.error(`❌ [ResilientStudio] Unexpected error re-establishing screen stream for ${p.socketId}:`, err);
              }
            });

            playerManagersRef.current.set(newScreenKey, screenPlayer);
            console.log(`✅ [ResilientStudio] Screen player re-created for:`, p.socketId);
          }

          return newMap;
        }

        // New participant
        console.log('✨ [ResilientStudio] New participant added:', {
          userId: p.userId,
          socketId: p.socketId,
          name: p.userName,
          isScreenSharing: p.isScreenSharing || false,
        });

        const participant: ResilientParticipant = {
          socketId: p.socketId,
          participantId: p.participantId,
          userId: p.userId,
          userName: p.userName,
          role: p.role,
          stream: null,
          cameraStream: null,
          mediaStream: null,
          screenStream: null,
          isCameraOn: p.isCameraOn,
          isMicOn: p.isMicOn,
          isScreenSharing: p.isScreenSharing || false, // Use backend value if provided
          hasRaisedHand: false,
          connectionQuality: 'good',
          // FIX: Set to 'connecting' if they have media, will change to 'connected' when stream arrives
          connectionState: (p.isCameraOn || p.isMicOn) ? 'connecting' : 'connected',
          streamPath: `studio_${sessionId}_${p.userId}_camera`, // Update to camera stream path
        };

        return new Map(prev).set(p.socketId, participant);
      });

      // Start playing their streams ONLY if they have camera OR mic enabled
      const hasMedia = p.isCameraOn || p.isMicOn;

      if (hasMedia) {
        console.log(`🎬 [ResilientStudio] ${p.userName} has media - creating WHEP player:`, {
          socketId: p.socketId,
          userId: p.userId,
          isCameraOn: p.isCameraOn,
          isMicOn: p.isMicOn,
        });
        createCameraPlayer(p.socketId, p.userId, p.userName);
      } else {
        console.log(`⏳ [ResilientStudio] ${p.userName} joined without media - WHEP player deferred`, {
          socketId: p.socketId,
          isCameraOn: p.isCameraOn,
          isMicOn: p.isMicOn,
        });
      }

      // ✅ FIX: Create screen player if new participant is screen sharing
      if (p.isScreenSharing) {
        // ✅ FIX: Use sessionIdRef to avoid stale closure
        const currentSessionId = sessionIdRef.current;
        if (!currentSessionId) {
          console.error('❌ [ResilientStudio] No sessionId, cannot create screen player');
          return;
        }

        console.log(`🖥️ [ResilientStudio] New participant ${p.userName} is screen sharing, creating screen player`);

        const screenKey = `${p.socketId}_screen`;
        const screenStreamPath = `studio_${currentSessionId}_${p.userId}_screen`;
        const screenPlayer = new WebRTCPlayerWithReconnection(screenStreamPath);

        screenPlayer.onStream((stream) => {
          console.log(`🖥️ [ResilientStudio] Received screen stream for new participant ${p.userName}:`, {
            socketId: p.socketId,
            streamId: stream.id,
            videoTracks: stream.getVideoTracks().length,
            audioTracks: stream.getAudioTracks().length,
          });
          setParticipants((prev) => {
            const updated = new Map(prev);
            const existing = updated.get(p.socketId);
            if (existing) {
              updated.set(p.socketId, { ...existing, screenStream: stream, isScreenSharing: true });
            }
            return updated;
          });
        });

        screenPlayer.startPlaying().catch((err) => {
          // ✅ FIX: Handle expected errors gracefully (including connection aborted)
          if (err.message?.includes('404') ||
              err.message?.includes('stream not found') ||
              err.message?.includes('not available') ||
              err.message?.includes('Connection aborted') ||
              err.message?.includes('operation was aborted')) {
            console.log(`⏳ [ResilientStudio] Screen stream not ready yet (${err.message}), will retry automatically`);
          } else {
            console.error(`❌ [ResilientStudio] Unexpected error playing screen stream for new participant ${p.socketId}:`, err);
          }
        });

        playerManagersRef.current.set(screenKey, screenPlayer);
        console.log(`✅ [ResilientStudio] Screen player created for new participant:`, p.socketId);
      }

      // Media stream player will be created later when host starts streaming
      // (via 'media-stream-started' socket event)
    };

    // Handle participant left
    const handleParticipantLeft = (data: { socketId: string; userId?: string; isPermanent: boolean }) => {
      console.log('👋 [ResilientStudio] Participant left:', {
        socketId: data.socketId,
        userId: data.userId,
        isPermanent: data.isPermanent,
        currentParticipantsCount: participants.size,
      });

      // Stop playing ALL their streams (camera, media, screen, additional sources)
      const cameraKey = `${data.socketId}_camera`;
      const mediaKey = `${data.socketId}_media`;
      const screenKey = `${data.socketId}_screen`;

      // Stop camera player
      const cameraPlayer = playerManagersRef.current.get(cameraKey);
      if (cameraPlayer) {
        console.log('🛑 [ResilientStudio] Stopping camera player for:', data.socketId);
        cameraPlayer.stopPlaying();
        playerManagersRef.current.delete(cameraKey);
      }

      // Stop media player
      const mediaPlayer = playerManagersRef.current.get(mediaKey);
      if (mediaPlayer) {
        console.log('🛑 [ResilientStudio] Stopping media player for:', data.socketId);
        mediaPlayer.stopPlaying();
        playerManagersRef.current.delete(mediaKey);
      }

      // Stop screen share player
      const screenPlayer = playerManagersRef.current.get(screenKey);
      if (screenPlayer) {
        console.log('🛑 [ResilientStudio] Stopping screen share player for:', data.socketId);
        screenPlayer.stopPlaying();
        playerManagersRef.current.delete(screenKey);
      }

      // Stop all additional source players for this participant
      const sourcesToRemove: string[] = [];
      playerManagersRef.current.forEach((player, key) => {
        if (key.startsWith(`${data.socketId}_source_`)) {
          console.log(`🛑 [ResilientStudio] Stopping additional source player: ${key}`);
          player.stopPlaying();
          sourcesToRemove.push(key);
        }
      });

      // Remove additional source players from map
      sourcesToRemove.forEach(key => playerManagersRef.current.delete(key));

      // Clean up additional sources from state
      setRemoteAdditionalSources((prev) => {
        const newMap = new Map(prev);
        let removedCount = 0;
        prev.forEach((source, sourceKey) => {
          if (source.socketId === data.socketId) {
            console.log(`🗑️ [ResilientStudio] Removing additional source from state: ${source.name}`);
            newMap.delete(sourceKey);
            removedCount++;
          }
        });
        if (removedCount > 0) {
          console.log(`✅ [ResilientStudio] Removed ${removedCount} additional source(s) from state`);
        }
        return newMap;
      });

      if (!cameraPlayer && !mediaPlayer && !screenPlayer && sourcesToRemove.length === 0) {
        console.log('⚠️ [ResilientStudio] No players found for:', data.socketId);
      } else {
        console.log(`✅ [ResilientStudio] Cleaned up ${[cameraPlayer, mediaPlayer, screenPlayer].filter(Boolean).length} main streams + ${sourcesToRemove.length} additional sources`);
      }

      // Remove from participants
      setParticipants((prev) => {
        const participant = prev.get(data.socketId);
        if (!participant) {
          console.warn('⚠️ [ResilientStudio] Participant not found in map:', data.socketId);
          return prev;
        }

        console.log('🗑️ [ResilientStudio] Removing participant from map:', {
          socketId: data.socketId,
          name: participant.userName,
          role: participant.role,
        });

        const newMap = new Map(prev);
        newMap.delete(data.socketId);

        console.log('✅ [ResilientStudio] Participant removed. New count:', newMap.size);
        return newMap;
      });
    };

    // Handle camera state changes
    const handleCameraChanged = (data: { socketId: string; isCameraOn: boolean }) => {
      console.log(`📹 [ResilientStudio] Camera state changed:`, data);

      // If camera is being enabled, create WHEP player if it doesn't exist
      if (data.isCameraOn) {
        const cameraKey = `${data.socketId}_camera`;
        const hasPlayer = playerManagersRef.current.has(cameraKey);

        if (!hasPlayer) {
          // ✅ FIX: Set to 'connecting' when creating player
          setParticipants((prev) => {
            const newMap = new Map(prev);
            const participant = newMap.get(data.socketId);
            if (participant) {
              console.log(`🎬 [ResilientStudio] Camera enabled - creating WHEP player for ${participant.userName}`);
              // Set to 'connecting' - will change to 'connected' when stream arrives
              newMap.set(data.socketId, {
                ...participant,
                isCameraOn: data.isCameraOn,
                connectionState: 'connecting',
              });
              createCameraPlayer(data.socketId, participant.userId, participant.userName);
            }
            return newMap;
          });
          return; // Early return to avoid double state update
        }
      }

      // Update participant state
      setParticipants((prev) => {
        const newMap = new Map(prev);
        const participant = newMap.get(data.socketId);
        if (participant) {
          // ✅ FIX: If turning off camera and mic is also off, keep as 'connected' (no media needed)
          const connectionState = (!data.isCameraOn && !participant.isMicOn) ? 'connected' : participant.connectionState;
          newMap.set(data.socketId, {
            ...participant,
            isCameraOn: data.isCameraOn,
            connectionState,
          });
        }
        return newMap;
      });
    };

    // Handle mic state changes
    const handleMicChanged = (data: { socketId: string; isMicOn: boolean }) => {
      console.log(`🎤 [ResilientStudio] Mic state changed:`, data);

      // If mic is being enabled, create WHEP player if it doesn't exist
      if (data.isMicOn) {
        const cameraKey = `${data.socketId}_camera`;
        const hasPlayer = playerManagersRef.current.has(cameraKey);

        if (!hasPlayer) {
          // ✅ FIX: Set to 'connecting' when creating player
          setParticipants((prev) => {
            const newMap = new Map(prev);
            const participant = newMap.get(data.socketId);
            if (participant) {
              console.log(`🎬 [ResilientStudio] Mic enabled - creating WHEP player for ${participant.userName}`);
              // Set to 'connecting' - will change to 'connected' when stream arrives
              newMap.set(data.socketId, {
                ...participant,
                isMicOn: data.isMicOn,
                connectionState: 'connecting',
              });
              createCameraPlayer(data.socketId, participant.userId, participant.userName);
            }
            return newMap;
          });
          return; // Early return to avoid double state update
        }
      }

      // Update participant state
      setParticipants((prev) => {
        const newMap = new Map(prev);
        const participant = newMap.get(data.socketId);
        if (participant) {
          // ✅ FIX: If turning off mic and camera is also off, keep as 'connected' (no media needed)
          const connectionState = (!data.isMicOn && !participant.isCameraOn) ? 'connected' : participant.connectionState;
          newMap.set(data.socketId, {
            ...participant,
            isMicOn: data.isMicOn,
            connectionState,
          });
        }
        return newMap;
      });
    };

    // Handle raise hand state changes
    const handleRaiseHandChanged = (data: { socketId: string; hasRaisedHand: boolean }) => {
      console.log(`✋ [ResilientStudio] ${data.hasRaisedHand ? 'Raised' : 'Lowered'} hand from:`, data.socketId);
      setParticipants((prev) => {
        const newMap = new Map(prev);
        const participant = newMap.get(data.socketId);
        if (participant) {
          newMap.set(data.socketId, { ...participant, hasRaisedHand: data.hasRaisedHand });
        }
        return newMap;
      });
    };

    // Handle recording events
    const handleRecordingStarted = async (data: {
      sessionId: string;
      recordingStartTime: number;
      sessionStartTime: number;
      recommendedQuality: any;
      recordingId: string;
    }) => {
      console.log('[ResilientStudio] Recording started broadcast received:', data);

      // ✅ CRITICAL: Check if already recording to prevent duplicate start
      // Use recordingState (state machine) instead of isRecording (React state) to avoid race conditions
      if (recordingState === 'recording' || isRecording) {
        console.warn('[ResilientStudio] Already recording, ignoring duplicate start event', {
          recordingState,
          isRecording
        });
        return;
      }

      // 🔍 DEBUG: Log current stream state
      console.log('[ResilientStudio] 🔍 Current stream state:', {
        hasLocalStream: !!localStream,
        localStreamTracks: localStream ? localStream.getTracks().length : 0,
        hasLocalScreenStream: !!localScreenStream,
        localScreenStreamTracks: localScreenStream ? localScreenStream.getTracks().length : 0,
        isScreenSharing,
        isRecording,
        hasMultiStreamManager: !!multiStreamManagerRef.current,
      });

      setIsRecording(true);

      // Auto-start recording for this participant
      try {
        // Collect available streams
        const streams: any = {};

        // ✅ FIX: Get stream from manager directly instead of state
        // State might not be updated yet due to async WebRTC initialization
        let actualLocalStream = localStream;
        if (!actualLocalStream && multiStreamManagerRef.current) {
          const managerStream = multiStreamManagerRef.current.getCameraStream();
          if (managerStream) {
            actualLocalStream = new MediaStream(managerStream.getTracks());
            console.log('[ResilientStudio] 🔧 Got stream from manager (state not updated yet)');
          }
        }

        // Add local camera stream if available
        if (actualLocalStream) {
          streams.camera = actualLocalStream;
          console.log('[ResilientStudio] Adding camera stream to recording');
        }

        // Add screen share stream if active
        if (localScreenStream && isScreenSharing) {
          streams.screen = localScreenStream;
          console.log('[ResilientStudio] Adding screen share stream to recording');
        }

        // Create audio-only stream from actualLocalStream if available
        if (actualLocalStream) {
          const audioTracks = actualLocalStream.getAudioTracks();
          if (audioTracks.length > 0) {
            streams.audio = new MediaStream(audioTracks);
            console.log('[ResilientStudio] Adding audio stream to recording');
          }
        }

        // Only start recording if we have at least one stream
        if (Object.keys(streams).length > 0) {
          console.log('[ResilientStudio] Starting distributed recording with streams:', Object.keys(streams));
          console.log('[ResilientStudio] Using shared recordingId:', data.recordingId);
          console.log('[ResilientStudio] Using shared quality settings:', data.recommendedQuality);

          // ✅ FIX: Ensure recording session is initialized before starting recording
          // If session not initialized yet (race condition), initialize it now
          if (!recordingCurrentSession) {
            console.log('[ResilientStudio] 🔧 Recording session not initialized yet, initializing now...');
            try {
              await recordingStartSession(data.sessionId);
              console.log('[ResilientStudio] ✅ Recording session initialized');
            } catch (sessionErr: any) {
              console.error('[ResilientStudio] ❌ Failed to initialize recording session:', sessionErr);
              throw sessionErr; // Can't record without session
            }
          }

          // ✅ Pass recordingId and quality settings from broadcast so all participants use the same settings
          // ✅ FIX #8 (PROPER ARCHITECTURE): RecordingContext automatically detects distributed recording
          // When sharedRecordingId is provided, upload timing is AUTOMATICALLY set to 'during' (no manual override needed)
          await recordingStartRecording(streams, data.recordingId, data.recommendedQuality);
          console.log('[ResilientStudio] ✅ Distributed recording started (upload timing auto-detected)');
        } else {
          console.warn('[ResilientStudio] ⚠️  No streams available for recording');
          console.warn('[ResilientStudio] 📹 Recording started by host, but you have no camera or microphone enabled.');
          console.warn('[ResilientStudio] 💡 You will not be recorded. Enable your camera/mic if you want to participate.');
        }
      } catch (err: any) {
        console.error('[ResilientStudio] ❌ Failed to start distributed recording:', err);
      }
    };

    const handleRecordingStopped = async (data: {
      sessionId: string;
      recordingEndTime: number;
      recordingId: string;
      reason?: string;
    }) => {
      console.log('[ResilientStudio] Recording stopped broadcast received:', data);

      // ✅ CRITICAL: Check if already stopped to prevent duplicate stop
      // Use recordingState (state machine) instead of isRecording (React state) to avoid race conditions
      if (recordingState === 'idle' || recordingState === 'ready' || !isRecording) {
        console.warn('[ResilientStudio] Not recording, ignoring duplicate stop event', {
          recordingState,
          isRecording
        });
        return;
      }

      setIsRecording(false);

      // Show notification if host disconnected
      if (data.reason === 'host-disconnected') {
        console.warn('[ResilientStudio] ⚠️  Recording stopped because host disconnected');
        // User will see the notification via toast in the UI
      }

      // Auto-stop recording for this participant
      try {
        console.log('[ResilientStudio] Stopping distributed recording');
        await recordingStopRecording();
        console.log('[ResilientStudio] ✅ Distributed recording stopped');
      } catch (err: any) {
        console.error('[ResilientStudio] ❌ Failed to stop distributed recording:', err);
      }
    };

    // ✅ FIX #14 (Scenario 6): Handle promotion to host when original host crashes
    const handlePromotedToHost = async (data: {
      sessionId: string;
      shouldFinalizeRecording: boolean;
      recordingId: string;
      message: string;
    }) => {
      console.log('[ResilientStudio] 🎖️  Promoted to host:', data);
      console.log('[ResilientStudio] 📣 Message:', data.message);

      // Update role to host
      setRole('host');

      // If recording is active and should finalize, stop and finalize
      if (isRecording && data.shouldFinalizeRecording && data.recordingId) {
        try {
          console.log('[ResilientStudio] 🔴 Stopping and finalizing recording as new host...');

          // Stop recording with finalization (shouldFinalize=true)
          await recordingStopRecording(true);

          setIsRecording(false);
          console.log('[ResilientStudio] ✅ Recording stopped and finalized successfully');
        } catch (err: any) {
          console.error('[ResilientStudio] ❌ Failed to finalize recording as new host:', err);
        }
      }

      // Show notification to user
      console.log('[ResilientStudio] ✅ You are now the host of this session');
    };

    // Handle session ended by host (End for All)
    const handleSessionEnded = async (data: { sessionId: string }) => {
      console.log('[ResilientStudio] 🔚 Session ended by host:', data);

      // Stop recording if active
      if (isRecording) {
        try {
          console.log('[ResilientStudio] Stopping recording due to session end');
          await recordingStopRecording();
          setIsRecording(false);
        } catch (err) {
          console.error('[ResilientStudio] Error stopping recording:', err);
        }
      }

      // Clean up and leave session
      try {
        // Stop all streams (camera + media)
        if (multiStreamManagerRef.current) {
          multiStreamManagerRef.current.stopAllStreams();
          multiStreamManagerRef.current = null;
        }

        // Stop all remote players
        playerManagersRef.current.forEach((player) => {
          player.stopPlaying();
        });
        playerManagersRef.current.clear();

        // Stop additional sources
        additionalSourcePublishersRef.current.forEach((publisher) => {
          publisher.stopPublishing();
        });
        additionalSourcePublishersRef.current.clear();

        // Clear state
        setParticipants(new Map());
        setSessionId(null);
        sessionIdRef.current = null;

        // Emit leave event to server
        if (socket) {
          socket.emit('leave-session', { sessionId: data.sessionId });
        }

        console.log('[ResilientStudio] ✅ Session ended cleanup complete');

        // Redirect to dashboard
        router.push('/dashboard');

        // Show notification (will be visible on dashboard)
        setTimeout(() => {
          alert('Host has ended the session for everyone');
        }, 500);
      } catch (err) {
        console.error('[ResilientStudio] Error during session end cleanup:', err);
      }
    };

    // Handle recording state sync (for late joiners)
    const handleRecordingStateSync = async (data: {
      sessionId: string;
      recordingInProgress: boolean;
      recordingStartTime: number;
      sessionStartTime: number;
      recordingId: string;
      participantJoinTime: number;
      recommendedQuality: any;
    }) => {
      console.log('[ResilientStudio] Recording state sync received (late joiner):', data);

      if (data.recordingInProgress) {
        setIsRecording(true);

        // Auto-start recording for late joiner
        try {
          // Collect available streams
          const streams: any = {};

          // Add local camera stream if available
          if (localStream) {
            streams.camera = localStream;
            console.log('[ResilientStudio] [Late Joiner] Adding camera stream to recording');
          }

          // Add screen share stream if active
          if (localScreenStream && isScreenSharing) {
            streams.screen = localScreenStream;
            console.log('[ResilientStudio] [Late Joiner] Adding screen share stream to recording');
          }

          // Create audio-only stream from localStream if available
          if (localStream) {
            const audioTracks = localStream.getAudioTracks();
            if (audioTracks.length > 0) {
              streams.audio = new MediaStream(audioTracks);
              console.log('[ResilientStudio] [Late Joiner] Adding audio stream to recording');
            }
          }

          // Only start recording if we have at least one stream
          if (Object.keys(streams).length > 0) {
            console.log('[ResilientStudio] [Late Joiner] Starting distributed recording with streams:', Object.keys(streams));
            console.log('[ResilientStudio] [Late Joiner] Using recordingId:', data.recordingId); // ✅ FIX #14 (Scenario 3)
            await recordingStartRecording(streams, data.recordingId, data.recommendedQuality); // ✅ FIX #14 (Scenario 3): Pass recordingId
            console.log('[ResilientStudio] [Late Joiner] ✅ Distributed recording started');
          } else {
            console.warn('[ResilientStudio] [Late Joiner] ⚠️  No streams available for recording');
            console.warn('[ResilientStudio] [Late Joiner] 📹 Recording is in progress, but you have no camera or microphone enabled.');
            console.warn('[ResilientStudio] [Late Joiner] 💡 You will not be recorded. Enable your camera/mic if you want to participate.');
          }
        } catch (err: any) {
          console.error('[ResilientStudio] [Late Joiner] ❌ Failed to start distributed recording:', err);
        }
      }
    };

    // ✅ FIX #4.5: Handle recording state response after socket reconnection
    // This prevents participants from getting stuck recording when socket disconnects
    const handleRecordingStateResponse = async (data: {
      isRecording: boolean;
      recordingId?: string;
      recordingStartTime?: number;
      sessionStartTime?: number;
      recommendedQuality?: any;
    }) => {
      console.log('[ResilientStudio] 🔄 Recording state response received after reconnect:', data);

      // ✅ FIX: Use recordingState (state machine) for accurate state, fallback to React state
      const localRecording = recordingState === 'recording' || isRecording; // Our local recording state
      const serverRecording = data.isRecording; // Server's recording state

      // Case 1: Server says recording, but we're not recording locally
      if (serverRecording && !localRecording) {
        console.warn('[ResilientStudio] ⚠️ Server says recording active, but we stopped locally - restarting recording');

        // ✅ FIX: Retry logic with exponential backoff (wait for streams to initialize after page refresh)
        const attemptRecordingRestart = async (attempt = 0): Promise<void> => {
          const MAX_ATTEMPTS = 10; // Max 10 attempts = ~20 seconds total
          const RETRY_DELAY = attempt === 0 ? 500 : 1000 * Math.pow(1.5, attempt - 1); // 0.5s, 1s, 1.5s, 2.25s, ...

          try {
            const streams: any = {};

            // Add local camera stream if available
            if (localStream) {
              streams.camera = localStream;
              console.log('[ResilientStudio] [Reconnect] Adding camera stream to recording');
            }

            // Add screen share stream if active
            if (localScreenStream && isScreenSharing) {
              streams.screen = localScreenStream;
              console.log('[ResilientStudio] [Reconnect] Adding screen share stream to recording');
            }

            // Create audio-only stream from localStream if available
            if (localStream) {
              const audioTracks = localStream.getAudioTracks();
              if (audioTracks.length > 0) {
                streams.audio = new MediaStream(audioTracks);
                console.log('[ResilientStudio] [Reconnect] Adding audio stream to recording');
              }
            }

            if (Object.keys(streams).length > 0) {
              console.log('[ResilientStudio] [Reconnect] Restarting recording with server recordingId:', data.recordingId);
              await recordingStartRecording(streams, data.recordingId, data.recommendedQuality);
              console.log('[ResilientStudio] [Reconnect] ✅ Recording restarted');
              showToast('info', 'Recording resumed after reconnection');
            } else {
              // ✅ FIX: No streams yet - retry after delay (page refresh scenario)
              if (attempt < MAX_ATTEMPTS) {
                console.log(`[ResilientStudio] [Reconnect] ⏳ No streams yet (attempt ${attempt + 1}/${MAX_ATTEMPTS}), retrying in ${RETRY_DELAY}ms...`);
                setTimeout(() => attemptRecordingRestart(attempt + 1), RETRY_DELAY);
              } else {
                console.error('[ResilientStudio] [Reconnect] ❌ Max retries reached - no streams available to restart recording');
                showToast('warning', 'Could not resume recording - please enable camera/mic and refresh');
              }
            }
          } catch (error) {
            console.error('[ResilientStudio] [Reconnect] ❌ Failed to restart recording:', error);
            // Retry on error as well
            if (attempt < MAX_ATTEMPTS) {
              console.log(`[ResilientStudio] [Reconnect] ⏳ Error occurred (attempt ${attempt + 1}/${MAX_ATTEMPTS}), retrying in ${RETRY_DELAY}ms...`);
              setTimeout(() => attemptRecordingRestart(attempt + 1), RETRY_DELAY);
            }
          }
        };

        // Start retry loop
        attemptRecordingRestart();
      }

      // Case 2: Server says not recording, but we're recording locally
      else if (!serverRecording && localRecording) {
        console.warn('[ResilientStudio] ⚠️ Server says recording stopped, but we\'re still recording locally - stopping');

        // Stop local recording (don't finalize - host already did)
        try {
          await recordingStopRecording(false); // shouldFinalize=false for participants
          console.log('[ResilientStudio] [Reconnect] ✅ Recording stopped to sync with server');
          showToast('info', 'Recording was stopped during disconnection');
        } catch (error) {
          console.error('[ResilientStudio] [Reconnect] ❌ Failed to stop recording:', error);
        }
      }

      // Case 3: States match - all good
      else if (serverRecording === localRecording) {
        console.log('[ResilientStudio] ✅ Recording state synced correctly with server');
      }
    };

    // Handle layout changes
    const handleLayoutChanged = (data: { layout: LayoutType }) => setLayout(data.layout);

    // Handle media stream started
    const handleMediaStreamStarted = (data: { hostSocketId: string; hostUserId: string }) => {
      console.log('🎵 [ResilientStudio] Media stream started by host:', data);

      // ✅ FIX: Use sessionIdRef to avoid stale closure
      const currentSessionId = sessionIdRef.current;
      if (!currentSessionId) {
        console.warn('⚠️ [ResilientStudio] No sessionId, cannot create media player');
        return;
      }

      // Create media stream player for the host
      const mediaKey = `${data.hostSocketId}_media`;

      // Check if player already exists
      if (playerManagersRef.current.has(mediaKey)) {
        console.log('⚠️ [ResilientStudio] Media player already exists for:', data.hostSocketId);
        return;
      }

      const mediaStreamPath = `studio_${currentSessionId}_${data.hostUserId}_media`;
      const mediaPlayer = new WebRTCPlayerWithReconnection(mediaStreamPath);

      mediaPlayer.onStream((stream) => {
        console.log(`🎵 [ResilientStudio] Received media stream from host:`, {
          socketId: data.hostSocketId,
          streamId: stream.id,
          tracks: stream.getTracks().length,
        });
        setParticipants((prev) => {
          const updated = new Map(prev);
          const existing = updated.get(data.hostSocketId);
          if (existing) {
            // IMPORTANT: Keep streams separate!
            // stream = cameraStream (unchanged, for video)
            // mediaStream = new media audio (played separately)
            updated.set(data.hostSocketId, { ...existing, mediaStream: stream });
          }
          return updated;
        });
      });

      mediaPlayer.startPlaying().catch((err) => {
        console.error(`❌ [ResilientStudio] Error playing media stream:`, err);
      });

      playerManagersRef.current.set(mediaKey, mediaPlayer);
      console.log(`✅ [ResilientStudio] Media player created for host:`, data.hostSocketId);
    };

    // Handle media stream stopped
    const handleMediaStreamStopped = (data: { hostSocketId: string }) => {
      console.log('🎵 [ResilientStudio] Media stream stopped by host:', data);

      const mediaKey = `${data.hostSocketId}_media`;
      const mediaPlayer = playerManagersRef.current.get(mediaKey);

      if (mediaPlayer) {
        console.log('🛑 [ResilientStudio] Stopping media player for:', data.hostSocketId);
        mediaPlayer.stopPlaying();
        playerManagersRef.current.delete(mediaKey);

        // Update participant to remove media stream
        setParticipants((prev) => {
          const updated = new Map(prev);
          const existing = updated.get(data.hostSocketId);
          if (existing) {
            // Remove media stream, keep camera stream unchanged
            updated.set(data.hostSocketId, { ...existing, mediaStream: null });
          }
          return updated;
        });
      }
    };

    // Handle screen share started
    const handleScreenShareStarted = (data: { socketId: string; userId: string; userName: string }) => {
      console.log('🖥️ [ResilientStudio] Screen share started by participant:', data);

      // ✅ FIX: Use sessionIdRef to avoid stale closure
      const currentSessionId = sessionIdRef.current;
      if (!currentSessionId) {
        console.warn('⚠️ [ResilientStudio] No sessionId, cannot create screen player');
        return;
      }

      // Update participant's isScreenSharing state
      setParticipants((prev) => {
        const updated = new Map(prev);
        const existing = updated.get(data.socketId);
        if (existing) {
          updated.set(data.socketId, { ...existing, isScreenSharing: true });
        }
        return updated;
      });

      // Create screen stream player
      const screenKey = `${data.socketId}_screen`;

      // Check if player already exists
      if (playerManagersRef.current.has(screenKey)) {
        console.log('⚠️ [ResilientStudio] Screen player already exists for:', data.socketId);
        return;
      }

      const screenStreamPath = `studio_${currentSessionId}_${data.userId}_screen`;
      const screenPlayer = new WebRTCPlayerWithReconnection(screenStreamPath);

      screenPlayer.onStream((stream) => {
        console.log(`🖥️ [ResilientStudio] Received screen stream from ${data.userName}:`, {
          socketId: data.socketId,
          streamId: stream.id,
          videoTracks: stream.getVideoTracks().length,
          audioTracks: stream.getAudioTracks().length,
        });
        setParticipants((prev) => {
          const updated = new Map(prev);
          const existing = updated.get(data.socketId);
          if (existing) {
            // Add screen stream while keeping camera and media streams separate
            updated.set(data.socketId, { ...existing, screenStream: stream, isScreenSharing: true });
          }
          return updated;
        });
      });

      screenPlayer.startPlaying().catch((err) => {
        // ✅ FIX: Handle expected errors gracefully (including connection aborted)
        if (err.message?.includes('404') ||
            err.message?.includes('stream not found') ||
            err.message?.includes('not available') ||
            err.message?.includes('Connection aborted') ||
            err.message?.includes('operation was aborted')) {
          console.log(`⏳ [ResilientStudio] Screen stream not ready yet (${err.message}), will retry automatically`);
        } else {
          console.error(`❌ [ResilientStudio] Unexpected error playing screen stream from ${data.socketId}:`, err);
        }
      });

      playerManagersRef.current.set(screenKey, screenPlayer);
      console.log(`✅ [ResilientStudio] Screen player created for:`, data.socketId);
    };

    // Handle screen share stopped
    const handleScreenShareStopped = (data: { socketId: string; userId: string }) => {
      console.log('🛑 [ResilientStudio] Screen share stopped by participant:', data);

      const screenKey = `${data.socketId}_screen`;
      const screenPlayer = playerManagersRef.current.get(screenKey);

      if (screenPlayer) {
        console.log('🛑 [ResilientStudio] Stopping screen player for:', data.socketId);
        screenPlayer.stopPlaying();
        playerManagersRef.current.delete(screenKey);

        // Update participant to remove screen stream
        setParticipants((prev) => {
          const updated = new Map(prev);
          const existing = updated.get(data.socketId);
          if (existing) {
            updated.set(data.socketId, { ...existing, screenStream: null, isScreenSharing: false });
          }
          return updated;
        });
      }
    };

    // Handle additional source added by participant
    const handleAdditionalSourceAdded = (data: { socketId: string; userId: string; sourceId: string; sourceName: string; sourceType: 'video' | 'audio' }) => {
      console.log('📹 [ResilientStudio] Additional source added by participant:', data);

      // ✅ FIX: Use sessionIdRef to avoid stale closure
      const currentSessionId = sessionIdRef.current;
      if (!currentSessionId) {
        console.warn('⚠️ [ResilientStudio] No sessionId, cannot create source player');
        return;
      }

      // Don't create WHEP player for your own additional sources
      // You already see the local preview from your own getUserMedia
      if (data.userId === currentUserIdRef.current) {
        console.log('⏭️ [ResilientStudio] Skipping WHEP player for own additional source:', data.sourceName);
        return;
      }

      // Create player for additional source
      const sourceKey = `${data.socketId}_${data.sourceId}`;

      // Check if player already exists
      if (playerManagersRef.current.has(sourceKey)) {
        console.log('⚠️ [ResilientStudio] Source player already exists for:', data.sourceId);
        return;
      }

      // Construct MediaMTX path for this source
      const sourceStreamPath = `studio_${currentSessionId}_${data.userId}_source_${data.sourceId}`;
      const sourcePlayer = new WebRTCPlayerWithReconnection(sourceStreamPath);

      sourcePlayer.onStream((stream) => {
        console.log(`📹 [ResilientStudio] Received additional source stream from ${data.sourceName}:`, {
          socketId: data.socketId,
          sourceId: data.sourceId,
          streamId: stream.id,
          videoTracks: stream.getVideoTracks().length,
          audioTracks: stream.getAudioTracks().length,
        });

        // Add stream to remote additional sources state
        setRemoteAdditionalSources((prev) => {
          const newMap = new Map(prev);
          newMap.set(sourceKey, {
            id: data.sourceId,
            socketId: data.socketId,
            userId: data.userId,
            name: data.sourceName,
            type: data.sourceType,
            stream: stream,
          });
          console.log(`✅ [ResilientStudio] Added remote source to state:`, data.sourceName);
          return newMap;
        });
      });

      sourcePlayer.startPlaying().catch((err) => {
        console.error(`❌ [ResilientStudio] Error playing source stream from ${data.socketId}:`, err);
      });

      playerManagersRef.current.set(sourceKey, sourcePlayer);
      console.log(`✅ [ResilientStudio] Source player created for:`, data.sourceId);
    };

    // Handle additional source removed
    const handleAdditionalSourceRemoved = (data: { socketId: string; sourceId: string }) => {
      console.log('🛑 [ResilientStudio] Additional source removed by participant:', data);

      const sourceKey = `${data.socketId}_${data.sourceId}`;
      const sourcePlayer = playerManagersRef.current.get(sourceKey);

      // Remove from remote additional sources state
      setRemoteAdditionalSources((prev) => {
        const newMap = new Map(prev);
        newMap.delete(sourceKey);
        console.log(`✅ [ResilientStudio] Removed remote source from state:`, data.sourceId);
        return newMap;
      });

      if (sourcePlayer) {
        console.log('🛑 [ResilientStudio] Stopping source player for:', data.sourceId);
        sourcePlayer.stopPlaying();
        playerManagersRef.current.delete(sourceKey);
      }
    };

    // Handle participant reconnecting
    const handleParticipantReconnecting = (data: { socketId: string; userId: string }) => {
      console.log('🔄 [ResilientStudio] Participant reconnecting:', data);
      setParticipants((prev) => {
        const updated = new Map(prev);
        const participant = updated.get(data.socketId);
        if (participant) {
          participant.connectionState = 'reconnecting';
          participant.reconnectingSince = Date.now();
          updated.set(data.socketId, participant);
        }
        return updated;
      });
    };

    // Handle participant reconnected
    const handleParticipantReconnected = (data: { socketId: string; userId: string }) => {
      console.log('✅ [ResilientStudio] Participant reconnected:', data);
      setParticipants((prev) => {
        const updated = new Map(prev);
        const participant = updated.get(data.socketId);
        if (participant) {
          participant.connectionState = 'connected';
          participant.reconnectingSince = undefined;
          updated.set(data.socketId, participant);
        }
        return updated;
      });
    };

    // Handle participant removed after timeout
    const handleParticipantTimeoutRemoved = (data: { socketId: string; userId: string; participantId?: string }) => {
      console.log('⏱️ [ResilientStudio] Participant timeout - removed:', data);

      // FIX #20: Add null safety checks
      if (!data.socketId && !data.userId) {
        console.warn('⚠️ [ResilientStudio] Timeout removal event missing both socketId and userId');
        return;
      }

      setParticipants((prev) => {
        const updated = new Map(prev);
        // Try to delete by socketId first
        if (data.socketId) {
          updated.delete(data.socketId);
        }
        // Fallback: if socketId not found, try to find by userId
        if (data.userId && updated.size > 0) {
          for (const [key, participant] of updated.entries()) {
            if (participant.userId === data.userId) {
              updated.delete(key);
              console.log(`🗑️ [ResilientStudio] Removed participant by userId fallback: ${data.userId}`);
              break;
            }
          }
        }
        return updated;
      });

      // Stop and remove player for this participant
      const player = playerManagersRef.current.get(data.socketId);
      if (player) {
        player.stopPlaying();
        playerManagersRef.current.delete(data.socketId);
      }
    };

    // Handle audio settings updated (broadcast to all)
    const handleAudioSettingsUpdated = (data: {
      targetUserId?: string; // Legacy format
      sourceId?: string; // New format
      settings: { volume: number; muted: boolean };
      updatedBy: string;
    }) => {
      // Determine which format is being used
      const isNewFormat = !!data.sourceId;

      // ✅ FIX: Convert legacy format to new format (append -camera suffix)
      // This ensures consistency with how settings are stored in globalAudioSettings Map
      let identifier: string;
      if (isNewFormat) {
        identifier = data.sourceId!;
      } else {
        // Legacy format - convert userId to userId-camera
        const userId = data.targetUserId!;
        // Check if it already has a suffix (shouldn't happen in legacy, but be safe)
        if (userId.includes('-screen') || userId.includes('-camera') || userId.includes('-source')) {
          identifier = userId;
        } else {
          identifier = `${userId}-camera`;
          console.log(`🔧 [ResilientStudio] Converted legacy broadcast: ${userId} → ${identifier}`);
        }
      }

      console.log(`📢 [ResilientStudio] RECEIVED audio-settings-updated broadcast:`, {
        format: isNewFormat ? 'sourceId' : 'legacy',
        rawIdentifier: data.sourceId || data.targetUserId,
        convertedIdentifier: identifier,
        volume: data.settings.volume,
        muted: data.settings.muted,
        updatedBy: data.updatedBy,
        mySocketId: socket.id,
        isMyUpdate: data.updatedBy === socket.id,
      });

      setGlobalAudioSettings((prev) => {
        const newMap = new Map(prev);
        const oldSettings = newMap.get(identifier);
        newMap.set(identifier, data.settings);

        console.log(`✅ [ResilientStudio] Updated globalAudioSettings Map:`, {
          identifier,
          format: isNewFormat ? 'sourceId' : 'legacy (converted)',
          oldSettings,
          newSettings: data.settings,
          changed: JSON.stringify(oldSettings) !== JSON.stringify(data.settings),
          mapSize: newMap.size,
          allKeys: Array.from(newMap.keys()),
          allEntries: Array.from(newMap.entries()),
        });
        return newMap;
      });
    };

    // Handle audio settings loaded (on join/rejoin)
    const handleAudioSettingsLoaded = (data: {
      settings?: Array<{ userId: string; settings: { volume: number; muted: boolean } }>; // Legacy format
      audioSources?: Array<{ // New format
        sourceId: string;
        sourceType: string;
        sourceName: string;
        volume: number;
        muted: boolean;
      }>;
    }) => {
      const settingsMap = new Map<string, { volume: number; muted: boolean }>();

      // Load legacy settings (if present)
      if (data.settings && data.settings.length > 0) {
        console.log(`🎚️ [ResilientStudio] Loaded ${data.settings.length} legacy audio settings`);
        data.settings.forEach((s) => {
          // Legacy format: construct sourceId as 'userId-camera' to match current format
          const sourceId = `${s.userId}-camera`;
          settingsMap.set(sourceId, s.settings);
          console.log(`🔧 [ResilientStudio] Converted legacy setting: ${s.userId} → ${sourceId}`, s.settings);
        });
      }

      // Load new audioSources (if present) - these take precedence
      if (data.audioSources && data.audioSources.length > 0) {
        console.log(`🎚️ [ResilientStudio] Loaded ${data.audioSources.length} audio sources`);
        data.audioSources.forEach((source) => {
          settingsMap.set(source.sourceId, {
            volume: source.volume,
            muted: source.muted,
          });
        });
      }

      setGlobalAudioSettings(settingsMap);
      console.log(`✅ [ResilientStudio] Total audio settings loaded: ${settingsMap.size}`);
    };

    // Register event handlers
    socket.on('existing-participants', handleExistingParticipants);
    socket.on('participant-joined', handleParticipantJoined);
    socket.on('participant-left', handleParticipantLeft);
    socket.on('participant-reconnecting', handleParticipantReconnecting);
    socket.on('participant-reconnected', handleParticipantReconnected);
    socket.on('participant-timeout-removed', handleParticipantTimeoutRemoved);
    socket.on('participant-camera-changed', handleCameraChanged);
    socket.on('participant-mic-changed', handleMicChanged);
    socket.on('participant-raise-hand-changed', handleRaiseHandChanged);
    socket.on('recording-started', handleRecordingStarted);
    socket.on('recording-stopped', handleRecordingStopped);
    socket.on('promoted-to-host', handlePromotedToHost); // ✅ FIX #14: Host migration
    socket.on('recording-state-sync', handleRecordingStateSync);
    socket.on('recording-state-response', handleRecordingStateResponse); // ✅ FIX #4.5: Reconnection sync
    socket.on('session-ended', handleSessionEnded);
    socket.on('layout-changed', handleLayoutChanged);
    socket.on('media-stream-started', handleMediaStreamStarted);
    socket.on('media-stream-stopped', handleMediaStreamStopped);
    socket.on('participant-screen-share-started', handleScreenShareStarted);
    socket.on('participant-screen-share-stopped', handleScreenShareStopped);
    socket.on('additional-source-added', handleAdditionalSourceAdded);
    socket.on('additional-source-removed', handleAdditionalSourceRemoved);
    socket.on('audio-settings-updated', handleAudioSettingsUpdated);
    socket.on('audio-settings-loaded', handleAudioSettingsLoaded);

    // NOTE: 'request-audio-settings' is already called in joinSession() at line 345
    // No need to request again here - it causes timing issues where settings arrive before participants

    // Cleanup
    return () => {
      socket.off('existing-participants', handleExistingParticipants);
      socket.off('participant-joined', handleParticipantJoined);
      socket.off('participant-left', handleParticipantLeft);
      socket.off('participant-reconnecting', handleParticipantReconnecting);
      socket.off('participant-reconnected', handleParticipantReconnected);
      socket.off('participant-timeout-removed', handleParticipantTimeoutRemoved);
      socket.off('participant-camera-changed', handleCameraChanged);
      socket.off('participant-mic-changed', handleMicChanged);
      socket.off('participant-raise-hand-changed', handleRaiseHandChanged);
      socket.off('recording-started', handleRecordingStarted);
      socket.off('recording-stopped', handleRecordingStopped);
      socket.off('promoted-to-host', handlePromotedToHost); // ✅ FIX #14: Host migration cleanup
      socket.off('recording-state-sync', handleRecordingStateSync);
      socket.off('recording-state-response', handleRecordingStateResponse); // ✅ FIX #4.5: Reconnection sync cleanup
      socket.off('session-ended', handleSessionEnded);
      socket.off('layout-changed', handleLayoutChanged);
      socket.off('media-stream-started', handleMediaStreamStarted);
      socket.off('media-stream-stopped', handleMediaStreamStopped);
      socket.off('participant-screen-share-started', handleScreenShareStarted);
      socket.off('participant-screen-share-stopped', handleScreenShareStopped);
      socket.off('additional-source-added', handleAdditionalSourceAdded);
      socket.off('additional-source-removed', handleAdditionalSourceRemoved);
      socket.off('audio-settings-updated', handleAudioSettingsUpdated);
      socket.off('audio-settings-loaded', handleAudioSettingsLoaded);
    };
  }, [socket, sessionId]); // Note: currentUserIdRef is a ref, so it doesn't need to be in dependencies

  /**
   * Handle socket reconnection (quick reconnection within 20s timeout)
   * When socket reconnects and we still have a sessionId, immediately re-join
   * This prevents the 20-second timeout from expiring
   */
  useEffect(() => {
    if (!socket) return;

    const handleReconnect = async () => {
      console.log('🔌 [ResilientStudio] Socket reconnected');

      // If we have a session ID, we were in a session before disconnect
      // Re-join immediately to cancel the backend's 20-second timeout
      if (sessionId && currentUserIdRef.current && currentUserNameRef.current && currentUserRoleRef.current) {
        console.log(`🔄 [ResilientStudio] Re-joining session after socket reconnect (${currentUserNameRef.current})`);

        try {
          // Re-emit join-studio to update backend with new socket ID
          socket.emit('join-studio', {
            studioId: sessionId,
            userId: currentUserIdRef.current,
            userName: currentUserNameRef.current,
            role: currentUserRoleRef.current,
            email: undefined,
            deviceInfo: {
              browser: navigator.userAgent,
              os: navigator.platform,
              userAgent: navigator.userAgent,
            },
            isMicOn,
            isCameraOn,
            isScreenSharing,
          });

          console.log('✅ [ResilientStudio] Re-join request sent after socket reconnect - this prevents 20s timeout!');

          // ✅ FIX #2: Query server for current recording state after reconnect
          console.log('🎥 [ResilientStudio] Querying server for recording state after reconnect...');
          socket.emit('query-recording-state', { sessionId });
        } catch (error) {
          console.error('❌ [ResilientStudio] Error re-joining after socket reconnect:', error);
        }
      }
    };

    // Listen for socket 'connect' event (fires when socket reconnects)
    socket.on('connect', handleReconnect);

    return () => {
      socket.off('connect', handleReconnect);
    };
  }, [socket, sessionId, isMicOn, isCameraOn, isScreenSharing]);

  /**
   * Auto-rejoin on page load (Zoom-style)
   * Checks localStorage for recent session and automatically rejoins
   * Only rejoins if disconnected within last 5 minutes
   * NOTE: This is a fallback for when user was removed (> 20s timeout or page reload)
   */
  useEffect(() => {
    const attemptAutoRejoin = async () => {
      // Only attempt if socket is connected and not already in a session
      if (!socket || !isConnected || sessionId || isAutoRejoining) {
        return;
      }

      const stored = localStorage.getItem(AUTO_REJOIN_STORAGE_KEY);
      if (!stored) {
        return;
      }

      try {
        const sessionData = JSON.parse(stored) as StoredSessionData;

        // ✅ WEBRTC FIX: Check if already in this session (via connectionStateManager)
        if (connectionStateManager.isInSession(sessionData.sessionId)) {
          console.log('[ResilientStudio] Already in session, skipping auto-rejoin:', sessionData.sessionId);
          return;
        }

        // ✅ WEBRTC FIX: Check if already joining (global check)
        if (connectionStateManager.isJoining()) {
          console.log('[ResilientStudio] Join already in progress, skipping auto-rejoin');
          return;
        }

        const elapsed = Date.now() - sessionData.timestamp;

        // ✅ WEBRTC FIX: Validate timestamp (not too old)
        if (elapsed > AUTO_REJOIN_WINDOW_MS) {
          console.log(`⏱️ [ResilientStudio] Session too old (${Math.round(elapsed / 1000)}s), clearing stored session`);
          localStorage.removeItem(AUTO_REJOIN_STORAGE_KEY);
          return;
        }

        // Check if within auto-rejoin window (5 minutes)
        console.log('🔄 [ResilientStudio] Auto-rejoin: Found recent session');
        console.log(`⏱️ [ResilientStudio] Time since disconnect: ${Math.round(elapsed / 1000)}s`);
        console.log(`📝 [ResilientStudio] Session: ${sessionData.sessionId}, User: ${sessionData.userName}`);

        setIsAutoRejoining(true);

        try {
          // ✅ WEBRTC FIX: Join is now idempotent via connectionStateManager
          await joinSession(
            sessionData.sessionId,
            sessionData.userId,
            sessionData.userName,
            sessionData.role
          );

          console.log('✅ [ResilientStudio] Auto-rejoin successful');

          // ✅ FIX #14 (Scenario 3): Query recording state after rejoin
          console.log('🎥 [ResilientStudio] Querying recording state after auto-rejoin...');
          socket?.emit('query-recording-state', { sessionId: sessionData.sessionId });
        } catch (error) {
          console.error('❌ [ResilientStudio] Auto-rejoin failed:', error);
          // Clear localStorage on failure
          localStorage.removeItem(AUTO_REJOIN_STORAGE_KEY);
        } finally {
          setIsAutoRejoining(false);
        }
      } catch (error) {
        console.error('❌ [ResilientStudio] Error parsing stored session:', error);
        localStorage.removeItem(AUTO_REJOIN_STORAGE_KEY);
      }
    };

    // Attempt auto-rejoin when socket connects
    if (socket && isConnected) {
      attemptAutoRejoin();
    }
  }, [socket, isConnected, sessionId, isAutoRejoining, joinSession]);

  /**
   * Auto-rejoin on network reconnection
   * When network comes back online, attempt to rejoin if there's a recent session
   */
  useEffect(() => {
    const handleOnline = async () => {
      console.log('🌐 [ResilientStudio] Network reconnected');

      // If already in a session, the existing reconnection logic will handle it
      if (sessionId) {
        console.log('ℹ️ [ResilientStudio] Already in session, letting existing reconnection handle it');
        return;
      }

      // Check for stored session and auto-rejoin
      const stored = localStorage.getItem(AUTO_REJOIN_STORAGE_KEY);
      if (!stored || isAutoRejoining) {
        return;
      }

      try {
        const sessionData = JSON.parse(stored) as StoredSessionData;
        const elapsed = Date.now() - sessionData.timestamp;

        if (elapsed < AUTO_REJOIN_WINDOW_MS && socket && isConnected) {
          console.log('🔄 [ResilientStudio] Network back - auto-rejoining session');

          setIsAutoRejoining(true);

          try {
            await joinSession(
              sessionData.sessionId,
              sessionData.userId,
              sessionData.userName,
              sessionData.role
            );

            console.log('✅ [ResilientStudio] Auto-rejoin after network restore successful');

            // ✅ FIX #14 (Scenario 3): Query recording state after rejoin
            console.log('🎥 [ResilientStudio] Querying recording state after network restore...');
            socket?.emit('query-recording-state', { sessionId: sessionData.sessionId });
          } catch (error) {
            console.error('❌ [ResilientStudio] Auto-rejoin after network restore failed:', error);
            localStorage.removeItem(AUTO_REJOIN_STORAGE_KEY);
          } finally {
            setIsAutoRejoining(false);
          }
        }
      } catch (error) {
        console.error('❌ [ResilientStudio] Error during network reconnection:', error);
      }
    };

    window.addEventListener('online', handleOnline);

    return () => {
      window.removeEventListener('online', handleOnline);
    };
  }, [socket, isConnected, sessionId, isAutoRejoining, joinSession]);

  /**
   * Cleanup on unmount
   * Note: In React Strict Mode (dev), this runs twice to test cleanup.
   * We DON'T stop media tracks here - only close peer connections.
   * Tracks are only stopped when explicitly leaving via leaveSession().
   */
  useEffect(() => {
    return () => {
      console.log('🧹 [ResilientStudio] Cleanup running (unmount or strict mode)');

      // Note: MultiStreamManager keeps streams alive during React Strict Mode remounts
      // No cleanup needed here - streams are managed by MultiStreamManager lifecycle

      // Stop all remote players
      playerManagersRef.current.forEach((player) => player.stopPlaying());
      playerManagersRef.current.clear();

      // DON'T stop local stream tracks here!
      // They will be stopped in leaveSession() when user actually leaves.
      // Keeping tracks alive allows React remounting to reuse them.
    };
  }, []);  // Empty deps - only run on actual unmount

  /**
   * Cleanup on browser close/reload
   * This ensures screen share and additional sources are properly stopped
   * when the user refreshes the page or closes the tab
   */
  useEffect(() => {
    const handleBeforeUnload = () => {
      console.log('🚪 [ResilientStudio] Browser closing/reloading - stopping all streams');

      // Update localStorage timestamp for auto-rejoin (keep session info for reload)
      const stored = localStorage.getItem(AUTO_REJOIN_STORAGE_KEY);
      if (stored) {
        try {
          const sessionData = JSON.parse(stored) as StoredSessionData;
          sessionData.timestamp = Date.now(); // Update timestamp
          localStorage.setItem(AUTO_REJOIN_STORAGE_KEY, JSON.stringify(sessionData));
          console.log('💾 [ResilientStudio] Updated auto-rejoin timestamp');
        } catch (error) {
          console.error('❌ [ResilientStudio] Failed to update localStorage:', error);
        }
      }

      // Stop all local streams (camera, screen, media, additional sources)
      if (multiStreamManagerRef.current) {
        console.log('⏹️ [ResilientStudio] Stopping MultiStreamManager streams');
        multiStreamManagerRef.current.stopAllStreams();
      }

      // Stop all additional source publishers
      if (additionalSourcePublishersRef.current.size > 0) {
        console.log(`⏹️ [ResilientStudio] Stopping ${additionalSourcePublishersRef.current.size} additional source publishers`);
        additionalSourcePublishersRef.current.forEach((publisher, sourceId) => {
          console.log(`🛑 [ResilientStudio] Stopping additional source: ${sourceId}`);
          publisher.stopPublishing(true);
        });
        additionalSourcePublishersRef.current.clear();
      }

      // Notify backend about cleanup (best effort - may not complete before unload)
      if (socket && sessionId) {
        socket.emit('browser-close', { sessionId, userId: currentUserIdRef.current });
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [socket, sessionId]);

  /**
   * ✅ ROBUSTNESS FIX: Network state monitoring (online/offline detection)
   * Discord does this - Immediate reconnect when network restored
   */
  useEffect(() => {
    const handleOnline = () => {
      console.log('🌐 [ResilientStudio] Network restored (online event)');

      // Reset connection state manager failures (allow immediate reconnect)
      connectionStateManager.resetFailures();

      // If we have a session but disconnected, trigger health check
      if (sessionId && socket && !isConnected) {
        console.log('🔄 [ResilientStudio] Network restored - checking connection health');
        // Socket.io will auto-reconnect, no manual action needed
      }
    };

    const handleOffline = () => {
      console.log('🌐 [ResilientStudio] Network lost (offline event)');
      // Don't trigger immediate actions - let existing reconnection logic handle it
      // Just log for diagnostics
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [sessionId, socket, isConnected]);

  /**
   * ✅ ROBUSTNESS FIX: Cross-tab detection (prevent duplicate streams)
   * Discord does this - Only one tab can be in same session
   */
  useEffect(() => {
    if (!sessionId) return;

    // Create BroadcastChannel for cross-tab communication
    const channel = new BroadcastChannel('opus-studio-sessions');

    // Announce when we join a session
    channel.postMessage({
      type: 'session-joined',
      sessionId,
      userId: currentUserIdRef.current,
      timestamp: Date.now()
    });

    // Listen for other tabs joining same session
    channel.onmessage = (event) => {
      if (event.data.type === 'session-joined' && event.data.sessionId === sessionId) {
        // Another tab joined the same session!
        console.warn('⚠️ [ResilientStudio] Another tab joined session:', sessionId);
        console.warn('⚠️ [ResilientStudio] This tab will leave to prevent duplicate streams');

        // Leave this session gracefully
        leaveSession();

        // Show notification to user
        setTimeout(() => {
          alert('This session is already open in another tab. This tab has been disconnected.');
        }, 500);
      }
    };

    return () => {
      // Announce we're leaving
      channel.postMessage({
        type: 'session-left',
        sessionId,
        timestamp: Date.now()
      });
      channel.close();
    };
  }, [sessionId, leaveSession]);

  const value: ResilientStudioContextValue = {
    connectionState,
    connectionQuality,
    isReconnecting,
    reconnectAttempt,
    isAutoRejoining,
    connectionMetrics,
    maxRetries,
    connectionManager: connectionManagerRef.current,
    participants,
    localStream,
    localScreenStream, // 🔧 FIX: Expose local screen stream for recording
    isCameraOn,
    isMicOn,
    isScreenSharing,
    hasRaisedHand,
    isRecording,
    layout,
    sessionId,
    joinSession,
    leaveSession,
    toggleCamera,
    toggleMic,
    startScreenShare,
    stopScreenShare,
    toggleScreenShare,
    toggleRaiseHand,
    sendReaction,
    startRecording,
    stopRecording,
    updateLayout,
    muteParticipant,
    manualReconnect,
    startMediaAudioStream,
    stopMediaAudioStream,
    startAdditionalSource,
    stopAdditionalSource,
    remoteAdditionalSources,
    globalAudioSettings,
    updateSourceVolume,
    toggleSourceMute,
    updateParticipantVolume,
    toggleParticipantMute,
  };

  return <ResilientStudioContext.Provider value={value}>{children}</ResilientStudioContext.Provider>;
};
