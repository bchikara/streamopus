'use client';

/**
 * Resilient Studio Context
 *
 * Enhanced version of StudioContext with:
 * - Automatic reconnection (like Zoom/Meet)
 * - Rejoin after page reload
 * - Connection quality monitoring
 * - WebRTC streaming with MediaMTX
 */

import React, { createContext, useContext, useEffect, useState, ReactNode, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useSocket } from './SocketContext';
import { useMediaSettings } from './MediaSettingsContext';
import { MultiStreamManager } from '@/lib/streaming/MultiStreamManager';
import { WebRTCPlayerWithReconnection } from '@/lib/streaming/WebRTCReconnectionManager';
import type { StudioRole, LayoutType, ConnectionState, ConnectionQuality, ParticipantConnectionState } from '@/types/studio';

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

  // Participants
  participants: Map<string, ResilientParticipant>;
  localStream: MediaStream | null;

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
  toggleCamera: () => void;
  toggleMic: () => void;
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
  const { socket, isConnected } = useSocket();
  const { settings: mediaSettings } = useMediaSettings();

  // Streaming managers
  const multiStreamManagerRef = useRef<MultiStreamManager | null>(null);
  const playerManagersRef = useRef<Map<string, WebRTCPlayerWithReconnection>>(new Map());
  const currentUserIdRef = useRef<string | null>(null); // Use ref to avoid stale closure issues

  // State
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [participants, setParticipants] = useState<Map<string, ResilientParticipant>>(new Map());
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);

  // Connection state
  const [connectionState, setConnectionState] = useState<ConnectionState>('disconnected');
  const [connectionQuality, setConnectionQuality] = useState<ConnectionQuality>('good');
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [reconnectAttempt, setReconnectAttempt] = useState(0);

  // Media state
  const [isCameraOn, setIsCameraOn] = useState(true);
  const [isMicOn, setIsMicOn] = useState(true);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [hasRaisedHand, setHasRaisedHand] = useState(false);

  // Session state
  const [isRecording, setIsRecording] = useState(false);
  const [layout, setLayout] = useState<LayoutType>('grid-2x2');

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
   * Join session with automatic reconnection support
   */
  const joinSession = useCallback(
    async (sessionId: string, userId: string, userName: string, role: StudioRole) => {
      if (!socket || !isConnected) {
        console.error('❌ [ResilientStudio] Socket not connected');
        throw new Error('Socket not connected');
      }

      console.log(`🎙️ [ResilientStudio] Joining session: ${sessionId} as ${role}`);
      setSessionId(sessionId);
      currentUserIdRef.current = userId; // Store current user's ID to prevent self-tracking
      console.log(`👤 [ResilientStudio] Set currentUserId to: ${userId}`);

      try {
        // Create MultiStreamManager
        const manager = new MultiStreamManager();

        // Get background effect from media settings
        const backgroundEffect = mediaSettings?.backgroundEffect || { type: 'none' as const };

        // Start camera stream
        await manager.startCameraStream({
          sessionId,
          userId,
          userName,
          role,
          cameraDeviceId: mediaSettings?.selectedCamera,
          micDeviceId: mediaSettings?.selectedMicrophone,
          cameraEnabled: mediaSettings?.cameraEnabled ?? true,
          micEnabled: mediaSettings?.microphoneEnabled ?? true,
          backgroundEffect,
        });

        // Get local camera stream for preview
        const stream = manager.getCameraStream();

        // DEBUG: Log stream details
        if (stream) {
          const videoTrack = stream.getVideoTracks()[0];
          const audioTrack = stream.getAudioTracks()[0];
          const settings = videoTrack?.getSettings();
          console.log('🎥 [ResilientStudio] Got local stream from manager:', {
            streamId: stream.id,
            videoTracks: stream.getVideoTracks().length,
            audioTracks: stream.getAudioTracks().length,
            videoTrackReadyState: videoTrack?.readyState,  // 'live' or 'ended'
            audioTrackReadyState: audioTrack?.readyState,
            videoTrackEnabled: videoTrack?.enabled,
            audioTrackEnabled: audioTrack?.enabled,
            videoTrackSettings: settings,
            trackWidth: settings?.width,
            trackHeight: settings?.height,
            frameRate: settings?.frameRate,
          });

          // ERROR: Check if tracks are stopped
          if (videoTrack?.readyState === 'ended') {
            console.error('❌ [ResilientStudio] Video track is ENDED/STOPPED! Cannot use this stream.');
            // Don't set a stream with ended tracks
            setLocalStream(null);
            return;
          }
          if (audioTrack?.readyState === 'ended') {
            console.error('❌ [ResilientStudio] Audio track is ENDED/STOPPED! Cannot use this stream.');
            // Don't set a stream with ended tracks
            setLocalStream(null);
            return;
          }
        } else {
          console.error('❌ [ResilientStudio] No stream returned from manager!');
        }

        setLocalStream(stream);
        setIsCameraOn(mediaSettings?.cameraEnabled ?? true);
        setIsMicOn(mediaSettings?.microphoneEnabled ?? true);

        multiStreamManagerRef.current = manager;

        // Join via socket (this handles both new join and rejoin in backend)
        socket.emit('join-studio', {
          studioId: sessionId,
          userId,
          userName,
          role,
          email: undefined, // TODO: Get from user context
          deviceInfo: {
            cameraId: mediaSettings?.selectedCamera,
            micId: mediaSettings?.selectedMicrophone,
            browser: navigator.userAgent,
            os: navigator.platform,
            userAgent: navigator.userAgent,
          },
          // Send current media state for rejoin synchronization
          isMicOn: mediaSettings?.microphoneEnabled ?? true,
          isCameraOn: mediaSettings?.cameraEnabled ?? true,
          isScreenSharing: false, // Screen sharing is never on during join
        });

        console.log('✅ [ResilientStudio] Joined session successfully');
      } catch (error) {
        console.error('❌ [ResilientStudio] Error joining session:', error);
        throw error;
      }
    },
    [socket, isConnected, mediaSettings]
  );

  /**
   * Leave session (explicit leave - cannot rejoin without approval)
   */
  const leaveSession = useCallback(() => {
    console.log('👋 [ResilientStudio] Leaving session');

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

    // Reset state
    setParticipants(new Map());
    setSessionId(null);
    setIsRecording(false);
    setConnectionState('disconnected');
  }, [socket, sessionId, localStream]);

  /**
   * Toggle camera
   */
  const toggleCamera = useCallback(() => {
    if (multiStreamManagerRef.current) {
      const newState = !isCameraOn;
      multiStreamManagerRef.current.toggleCamera(newState);
      setIsCameraOn(newState);

      // Notify backend
      if (socket && sessionId) {
        socket.emit('camera-state-changed', { sessionId, isCameraOn: newState });
      }
    }
  }, [isCameraOn, socket, sessionId]);

  /**
   * Toggle microphone
   */
  const toggleMic = useCallback(() => {
    if (multiStreamManagerRef.current) {
      const newState = !isMicOn;
      multiStreamManagerRef.current.toggleMicrophone(newState);
      setIsMicOn(newState);

      // Notify backend
      if (socket && sessionId) {
        socket.emit('mic-state-changed', { sessionId, isMicOn: newState });
      }
    }
  }, [isMicOn, socket, sessionId]);

  /**
   * Start screen sharing
   */
  const startScreenShare = useCallback(async (screenStream: MediaStream): Promise<void> => {
    if (!multiStreamManagerRef.current) {
      throw new Error('Stream manager not initialized');
    }

    try {
      console.log('🖥️ [ResilientStudio] Starting screen share stream...');

      // Start streaming the screen to MediaMTX
      await multiStreamManagerRef.current.startScreenStream(screenStream);

      setIsScreenSharing(true);
      console.log('✅ [ResilientStudio] Screen share started successfully');
    } catch (error) {
      console.error('❌ [ResilientStudio] Failed to start screen share:', error);
      throw error;
    }
  }, []);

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
    setIsScreenSharing(false);
    console.log('✅ [ResilientStudio] Screen share stopped');
  }, []);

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
   * Socket event handlers
   */
  useEffect(() => {
    if (!socket) return;

    // Handle existing participants
    const handleExistingParticipants = (existingParticipants: any[]) => {
      console.log('👥 [ResilientStudio] Existing participants:', existingParticipants);
      console.log('👤 [ResilientStudio] My socketId:', socket.id, 'My userId:', currentUserIdRef.current);

      setParticipants((prev) => {
        const newMap = new Map(prev);

        existingParticipants.forEach((p) => {
          console.log('🔍 [ResilientStudio] Processing participant:', {
            name: p.userName,
            userId: p.userId,
            socketId: p.socketId,
            role: p.role,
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

            // Stop old player
            const oldPlayer = playerManagersRef.current.get(oldSocketId);
            if (oldPlayer) {
              oldPlayer.stopPlaying();
              playerManagersRef.current.delete(oldSocketId);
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
            connectionState: 'connected', // Initial state
            streamPath: `studio_${sessionId}_${p.userId}_camera`, // Update to camera stream path
          };

          newMap.set(p.socketId, participant);

          // Start playing their streams (camera + media)
          console.log(`🎬 [ResilientStudio] Starting players for existing participant ${p.userName}:`, {
            socketId: p.socketId,
            userId: p.userId,
            role: p.role,
          });

          // Guard: Check if players already exist to prevent duplicates from React Strict Mode
          const cameraKey = `${p.socketId}_camera`;
          const mediaKey = `${p.socketId}_media`;

          if (playerManagersRef.current.has(cameraKey)) {
            console.log(`⚠️ [ResilientStudio] Camera player already exists for ${p.socketId}, skipping creation`);
            return;
          }

          // 1. Create camera stream player (video + mic) - ALL participants
          const cameraStreamPath = `studio_${sessionId}_${p.userId}_camera`;
          const cameraPlayer = new WebRTCPlayerWithReconnection(cameraStreamPath);

          cameraPlayer.onStream((stream) => {
            console.log(`📹 [ResilientStudio] Received camera stream for ${p.userName}:`, {
              socketId: p.socketId,
              streamId: stream.id,
              tracks: stream.getTracks().length,
            });
            setParticipants((prev) => {
              const updated = new Map(prev);
              const existing = updated.get(p.socketId);
              if (existing) {
                // IMPORTANT: Don't combine streams! Keep them separate.
                // stream = cameraStream (for video display)
                // mediaStream = kept separate (for audio playback)
                updated.set(p.socketId, { ...existing, cameraStream: stream, stream: stream });
              }
              return updated;
            });
          });

          cameraPlayer.startPlaying().catch((err) => {
            console.error(`❌ [ResilientStudio] Error playing camera stream for ${p.socketId}:`, err);
          });

          playerManagersRef.current.set(cameraKey, cameraPlayer);
          console.log(`✅ [ResilientStudio] Camera player added for:`, p.socketId);

          // 2. Create screen stream player if participant is already screen sharing (for late joiners)
          if (p.isScreenSharing) {
            const screenKey = `${p.socketId}_screen`;

            // Check if screen player already exists
            if (!playerManagersRef.current.has(screenKey)) {
              console.log(`🖥️ [ResilientStudio] Participant ${p.userName} is already screen sharing, creating screen player`);

              const screenStreamPath = `studio_${sessionId}_${p.userId}_screen`;
              const screenPlayer = new WebRTCPlayerWithReconnection(screenStreamPath);

              screenPlayer.onStream((stream) => {
                console.log(`🖥️ [ResilientStudio] Received screen stream for ${p.userName}:`, {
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
                console.error(`❌ [ResilientStudio] Error playing screen stream for ${p.socketId}:`, err);
              });

              playerManagersRef.current.set(screenKey, screenPlayer);
              console.log(`✅ [ResilientStudio] Screen player added for:`, p.socketId);
            }
          }

          // 3. Media stream player will be created later when host starts streaming
          // (via 'media-stream-started' socket event)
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

          // Stop old players if they exist (camera + media)
          const oldCameraKey = `${oldSocketId}_camera`;
          const oldMediaKey = `${oldSocketId}_media`;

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
            connectionState: 'connected', // They just joined/reconnected
            reconnectingSince: undefined, // Clear reconnection timestamp
            streamPath: `studio_${sessionId}_${p.userId}_camera`, // Update to camera stream path
          };

          newMap.set(p.socketId, updatedParticipant);
          return newMap;
        }

        // New participant
        console.log('✨ [ResilientStudio] New participant added:', {
          userId: p.userId,
          socketId: p.socketId,
          name: p.userName,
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
          isScreenSharing: false,
          hasRaisedHand: false,
          connectionQuality: 'good',
          connectionState: 'connected', // Initial state
          streamPath: `studio_${sessionId}_${p.userId}_camera`, // Update to camera stream path
        };

        return new Map(prev).set(p.socketId, participant);
      });

      // Start playing their streams (camera + media)
      if (sessionId) {
        console.log(`🎬 [ResilientStudio] Starting players for ${p.userName}:`, {
          socketId: p.socketId,
          userId: p.userId,
          role: p.role,
        });

        // Guard: Check if players already exist to prevent duplicates from React Strict Mode
        const cameraKey = `${p.socketId}_camera`;
        const mediaKey = `${p.socketId}_media`;

        if (playerManagersRef.current.has(cameraKey)) {
          console.log(`⚠️ [ResilientStudio] Camera player already exists for ${p.socketId}, skipping creation`);
          return;
        }

        // 1. Create camera stream player (video + mic) - ALL participants
        const cameraStreamPath = `studio_${sessionId}_${p.userId}_camera`;
        const cameraPlayer = new WebRTCPlayerWithReconnection(cameraStreamPath);

        cameraPlayer.onStream((stream) => {
          console.log(`📹 [ResilientStudio] Received camera stream for ${p.userName}:`, {
            socketId: p.socketId,
            streamId: stream.id,
            tracks: stream.getTracks().length,
          });
          setParticipants((prev) => {
            const updated = new Map(prev);
            const existing = updated.get(p.socketId);
            if (existing) {
              // IMPORTANT: Don't combine streams! Keep them separate.
              // stream = cameraStream (for video display)
              // mediaStream = kept separate (for audio playback)
              updated.set(p.socketId, { ...existing, cameraStream: stream, stream: stream });
            }
            return updated;
          });
        });

        cameraPlayer.startPlaying().catch((err) => {
          console.error(`❌ [ResilientStudio] Error playing camera stream for ${p.socketId}:`, err);
        });

        playerManagersRef.current.set(cameraKey, cameraPlayer);
        console.log(`✅ [ResilientStudio] Camera player added for:`, p.socketId);

        // 2. Media stream player will be created later when host starts streaming
        // (via 'media-stream-started' socket event)
      } else {
        console.error(`❌ [ResilientStudio] No sessionId, cannot start players for ${p.userName}`);
      }
    };

    // Handle participant left
    const handleParticipantLeft = (data: { socketId: string; userId?: string; isPermanent: boolean }) => {
      console.log('👋 [ResilientStudio] Participant left:', {
        socketId: data.socketId,
        userId: data.userId,
        isPermanent: data.isPermanent,
        currentParticipantsCount: participants.size,
      });

      // Stop playing their streams (camera + media)
      const cameraKey = `${data.socketId}_camera`;
      const mediaKey = `${data.socketId}_media`;

      const cameraPlayer = playerManagersRef.current.get(cameraKey);
      if (cameraPlayer) {
        console.log('🛑 [ResilientStudio] Stopping camera player for:', data.socketId);
        cameraPlayer.stopPlaying();
        playerManagersRef.current.delete(cameraKey);
      }

      const mediaPlayer = playerManagersRef.current.get(mediaKey);
      if (mediaPlayer) {
        console.log('🛑 [ResilientStudio] Stopping media player for:', data.socketId);
        mediaPlayer.stopPlaying();
        playerManagersRef.current.delete(mediaKey);
      }

      if (!cameraPlayer && !mediaPlayer) {
        console.log('⚠️ [ResilientStudio] No players found for:', data.socketId);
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
      setParticipants((prev) => {
        const newMap = new Map(prev);
        const participant = newMap.get(data.socketId);
        if (participant) {
          newMap.set(data.socketId, { ...participant, isCameraOn: data.isCameraOn });
        }
        return newMap;
      });
    };

    // Handle mic state changes
    const handleMicChanged = (data: { socketId: string; isMicOn: boolean }) => {
      setParticipants((prev) => {
        const newMap = new Map(prev);
        const participant = newMap.get(data.socketId);
        if (participant) {
          newMap.set(data.socketId, { ...participant, isMicOn: data.isMicOn });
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
    const handleRecordingStarted = () => setIsRecording(true);
    const handleRecordingStopped = () => setIsRecording(false);

    // Handle layout changes
    const handleLayoutChanged = (data: { layout: LayoutType }) => setLayout(data.layout);

    // Handle media stream started
    const handleMediaStreamStarted = (data: { hostSocketId: string; hostUserId: string }) => {
      console.log('🎵 [ResilientStudio] Media stream started by host:', data);

      if (!sessionId) {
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

      const mediaStreamPath = `studio_${sessionId}_${data.hostUserId}_media`;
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

      if (!sessionId) {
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

      const screenStreamPath = `studio_${sessionId}_${data.userId}_screen`;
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
        console.error(`❌ [ResilientStudio] Error playing screen stream from ${data.socketId}:`, err);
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
    socket.on('layout-changed', handleLayoutChanged);
    socket.on('media-stream-started', handleMediaStreamStarted);
    socket.on('media-stream-stopped', handleMediaStreamStopped);
    socket.on('participant-screen-share-started', handleScreenShareStarted);
    socket.on('participant-screen-share-stopped', handleScreenShareStopped);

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
      socket.off('layout-changed', handleLayoutChanged);
      socket.off('media-stream-started', handleMediaStreamStarted);
      socket.off('media-stream-stopped', handleMediaStreamStopped);
      socket.off('participant-screen-share-started', handleScreenShareStarted);
      socket.off('participant-screen-share-stopped', handleScreenShareStopped);
    };
  }, [socket, sessionId]); // Note: currentUserIdRef is a ref, so it doesn't need to be in dependencies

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

  const value: ResilientStudioContextValue = {
    connectionState,
    connectionQuality,
    isReconnecting,
    reconnectAttempt,
    participants,
    localStream,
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
  };

  return <ResilientStudioContext.Provider value={value}>{children}</ResilientStudioContext.Provider>;
};
