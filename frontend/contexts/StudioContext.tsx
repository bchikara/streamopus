'use client';

import React, { createContext, useContext, useEffect, useState, ReactNode, useCallback } from 'react';
import { useSocket } from './SocketContext';
import { useMediaSettings } from './MediaSettingsContext';
import { StudioManager } from '@/lib/webrtc/StudioManager';
import type { Participant, StudioRole, LayoutType } from '@/types/studio';

interface StudioContextValue {
  studioManager: StudioManager | null;
  participants: Map<string, Participant>;
  localStream: MediaStream | null;
  mediaStream: MediaStream | null; // Media audio stream for playback
  isRecording: boolean;
  layout: LayoutType;
  isCameraOn: boolean;
  isMicOn: boolean;
  joinStudio: (studioId: string, userId: string, userName: string, role: StudioRole) => Promise<void>;
  leaveStudio: () => void;
  toggleCamera: () => void;
  toggleMic: () => void;
  startRecording: () => void;
  stopRecording: () => void;
  updateLayout: (layout: LayoutType) => void;
  muteParticipant: (socketId: string, type: 'audio' | 'video') => void;
  startMediaStream: (audioElement: HTMLAudioElement) => void;
  stopMediaStream: () => void;
}

const StudioContext = createContext<StudioContextValue>({
  studioManager: null,
  participants: new Map(),
  localStream: null,
  mediaStream: null,
  isRecording: false,
  layout: 'grid-2x2',
  isCameraOn: true,
  isMicOn: true,
  joinStudio: async () => {},
  leaveStudio: () => {},
  toggleCamera: () => {},
  toggleMic: () => {},
  startRecording: () => {},
  stopRecording: () => {},
  updateLayout: () => {},
  muteParticipant: () => {},
  startMediaStream: () => {},
  stopMediaStream: () => {},
});

export const useStudio = () => {
  const context = useContext(StudioContext);
  if (!context) {
    throw new Error('useStudio must be used within a StudioProvider');
  }
  return context;
};

interface StudioProviderProps {
  children: ReactNode;
}

export const StudioProvider: React.FC<StudioProviderProps> = ({ children }) => {
  const { socket, isConnected } = useSocket();
  const { settings: mediaSettings } = useMediaSettings();
  const [studioManager, setStudioManager] = useState<StudioManager | null>(null);
  const [participants, setParticipants] = useState<Map<string, Participant>>(new Map());
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [mediaStream, setMediaStream] = useState<MediaStream | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [layout, setLayout] = useState<LayoutType>('grid-2x2');
  const [isCameraOn, setIsCameraOn] = useState(true);
  const [isMicOn, setIsMicOn] = useState(true);

  // Get user media (camera + microphone) using saved settings
  const getUserMedia = useCallback(async () => {
    try {
      // Use mediaSettings with fallback to defaults if not available
      const cameraEnabled = mediaSettings?.cameraEnabled ?? true;
      const micEnabled = mediaSettings?.microphoneEnabled ?? true;
      const selectedCamera = mediaSettings?.selectedCamera;
      const selectedMic = mediaSettings?.selectedMicrophone;

      const constraints: MediaStreamConstraints = {
        video: cameraEnabled ? {
          deviceId: selectedCamera ? { ideal: selectedCamera } : undefined,
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: { ideal: 30 },
        } : false,
        audio: micEnabled ? {
          deviceId: selectedMic ? { ideal: selectedMic } : undefined,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          sampleRate: 48000,
        } : false,
      };

      console.log('📹 [Studio] Requesting user media with settings:', constraints);
      const stream = await navigator.mediaDevices.getUserMedia(constraints);

      console.log('✅ [Studio] Got user media');
      setLocalStream(stream);
      setIsCameraOn(cameraEnabled);
      setIsMicOn(micEnabled);
      return stream;
    } catch (error) {
      console.error('❌ [Studio] Error getting user media:', error);
      throw error;
    }
  }, [mediaSettings]);

  // Join studio
  const joinStudio = useCallback(
    async (studioId: string, userId: string, userName: string, role: StudioRole) => {
      if (!socket || !isConnected) {
        console.error('❌ [Studio] Socket not connected');
        return;
      }

      console.log(`🎙️ [Studio] Joining studio: ${studioId} as ${role}`);

      // Get user media first
      const stream = await getUserMedia();

      // Create studio manager
      const manager = new StudioManager(socket, studioId, userId, userName, role);

      // Set local stream
      manager.setLocalStream(stream);

      // Handle participant streams
      manager.onParticipantStream((socketId, remoteStream) => {
        console.log(`👥 [Studio] Adding participant stream: ${socketId}`);
        setParticipants((prev) => {
          const newMap = new Map(prev);
          const existing = newMap.get(socketId);
          if (existing) {
            // Update existing participant with stream
            newMap.set(socketId, { ...existing, stream: remoteStream });
          } else {
            // Create new participant entry (metadata will be merged from socket events)
            newMap.set(socketId, {
              socketId,
              userId: socketId,
              userName: 'Connecting...',
              role: 'guest',
              stream: remoteStream,
              isCameraOn: true,
              isMicOn: true,
              isHandRaised: false,
              audioLevel: 0,
            });
          }
          return newMap;
        });
      });

      // Handle participant left
      manager.onParticipantLeft((socketId) => {
        console.log(`👋 [Studio] Removing participant: ${socketId}`);
        setParticipants((prev) => {
          const newMap = new Map(prev);
          newMap.delete(socketId);
          return newMap;
        });
      });

      setStudioManager(manager);

      // Join the room
      manager.join();

      // Listen for participant metadata from backend
      socket.on('participant-joined', (participantData: any) => {
        console.log(`👋 [Studio] Participant joined event:`, participantData);
        setParticipants((prev) => {
          const newMap = new Map(prev);
          const existing = newMap.get(participantData.socketId);
          if (existing) {
            // Merge metadata with existing stream data
            newMap.set(participantData.socketId, {
              ...existing,
              userId: participantData.userId,
              userName: participantData.userName,
              role: participantData.role,
              isCameraOn: participantData.isCameraOn ?? true,
              isMicOn: participantData.isMicOn ?? true,
            });
          } else {
            // Create participant entry with metadata (stream will be added later)
            newMap.set(participantData.socketId, {
              socketId: participantData.socketId,
              userId: participantData.userId,
              userName: participantData.userName,
              role: participantData.role,
              stream: null,
              isCameraOn: participantData.isCameraOn ?? true,
              isMicOn: participantData.isMicOn ?? true,
              isHandRaised: false,
              audioLevel: 0,
            });
          }
          return newMap;
        });
      });

      // Listen for existing participants metadata
      socket.on('existing-participants', (existingParticipants: any[]) => {
        console.log(`👥 [Studio] Existing participants:`, existingParticipants);
        setParticipants((prev) => {
          const newMap = new Map(prev);
          existingParticipants.forEach((participantData) => {
            const existing = newMap.get(participantData.socketId);
            if (existing) {
              // Merge metadata
              newMap.set(participantData.socketId, {
                ...existing,
                userId: participantData.userId,
                userName: participantData.userName,
                role: participantData.role,
                isCameraOn: participantData.isCameraOn ?? true,
                isMicOn: participantData.isMicOn ?? true,
              });
            } else {
              // Create entry
              newMap.set(participantData.socketId, {
                socketId: participantData.socketId,
                userId: participantData.userId,
                userName: participantData.userName,
                role: participantData.role,
                stream: null,
                isCameraOn: participantData.isCameraOn ?? true,
                isMicOn: participantData.isMicOn ?? true,
                isHandRaised: false,
                audioLevel: 0,
              });
            }
          });
          return newMap;
        });
      });

      // Listen for camera state changes
      socket.on('participant-camera-changed', ({ socketId, isCameraOn }: { socketId: string; isCameraOn: boolean }) => {
        console.log(`📹 [Studio] Participant ${socketId} camera: ${isCameraOn}`);
        setParticipants((prev) => {
          const newMap = new Map(prev);
          const participant = newMap.get(socketId);
          if (participant) {
            newMap.set(socketId, { ...participant, isCameraOn });
          }
          return newMap;
        });
      });

      // Listen for mic state changes
      socket.on('participant-mic-changed', ({ socketId, isMicOn }: { socketId: string; isMicOn: boolean }) => {
        console.log(`🎤 [Studio] Participant ${socketId} mic: ${isMicOn}`);
        setParticipants((prev) => {
          const newMap = new Map(prev);
          const participant = newMap.get(socketId);
          if (participant) {
            newMap.set(socketId, { ...participant, isMicOn });
          }
          return newMap;
        });
      });

      // Cleanup function to remove socket listeners
      return () => {
        socket.off('participant-joined');
        socket.off('existing-participants');
        socket.off('participant-camera-changed');
        socket.off('participant-mic-changed');
      };
    },
    [socket, isConnected, getUserMedia]
  );

  // Leave studio
  const leaveStudio = useCallback(() => {
    console.log('👋 [Studio] Leaving studio');

    if (studioManager) {
      studioManager.leave();
      setStudioManager(null);
    }

    if (localStream) {
      localStream.getTracks().forEach((track) => track.stop());
      setLocalStream(null);
    }

    setParticipants(new Map());
    setIsRecording(false);
  }, [studioManager, localStream]);

  // Toggle camera
  const toggleCamera = useCallback(() => {
    console.log('📹 [StudioContext] toggleCamera called, current state:', isCameraOn);
    if (studioManager) {
      studioManager.toggleCamera();
      setIsCameraOn((prev) => {
        console.log('📹 [StudioContext] Changing camera state from', prev, 'to', !prev);
        return !prev;
      });
    } else {
      console.warn('⚠️ [StudioContext] toggleCamera called but no studioManager');
    }
  }, [studioManager, isCameraOn]);

  // Toggle microphone
  const toggleMic = useCallback(() => {
    console.log('🎤 [StudioContext] toggleMic called, current state:', isMicOn);
    if (studioManager) {
      studioManager.toggleMic();
      setIsMicOn((prev) => {
        console.log('🎤 [StudioContext] Changing mic state from', prev, 'to', !prev);
        return !prev;
      });
    } else {
      console.warn('⚠️ [StudioContext] toggleMic called but no studioManager');
    }
  }, [studioManager, isMicOn]);

  // Start recording
  const startRecording = useCallback(() => {
    if (studioManager) {
      studioManager.startRecording();
      setIsRecording(true);
    }
  }, [studioManager]);

  // Stop recording
  const stopRecording = useCallback(() => {
    if (studioManager) {
      studioManager.stopRecording();
      setIsRecording(false);
    }
  }, [studioManager]);

  // Update layout
  const updateLayout = useCallback(
    (newLayout: LayoutType) => {
      if (studioManager) {
        studioManager.updateLayout(newLayout);
        setLayout(newLayout);
      }
    },
    [studioManager]
  );

  // Mute participant (host only)
  const muteParticipant = useCallback(
    (socketId: string, type: 'audio' | 'video') => {
      if (studioManager) {
        studioManager.muteParticipant(socketId, type);
      }
    },
    [studioManager]
  );

  // Start media stream (capture audio from audio element)
  const startMediaStream = useCallback(
    (audioElement: HTMLAudioElement) => {
      try {
        if (!(audioElement as any).captureStream) return;

        const capturedStream = (audioElement as any).captureStream() as MediaStream;
        const mediaTrack = capturedStream.getAudioTracks()[0];

        if (!mediaTrack) return;

        setMediaStream(capturedStream);

        if (studioManager) {
          studioManager.addMediaTrack(mediaTrack, capturedStream);
        }
      } catch (error) {
        // Silent fail
      }
    },
    [studioManager]
  );

  // Stop media stream
  const stopMediaStream = useCallback(() => {
    if (mediaStream) {
      mediaStream.getTracks().forEach((track) => track.stop());

      if (studioManager) {
        studioManager.removeMediaTrack();
      }

      setMediaStream(null);
    }
  }, [mediaStream, studioManager]);

  // Listen for recording events
  useEffect(() => {
    if (!socket) return;

    const handleRecordingStarted = () => {
      console.log('🎬 [Studio] Recording started');
      setIsRecording(true);
    };

    const handleRecordingStopped = () => {
      console.log('⏹️ [Studio] Recording stopped');
      setIsRecording(false);
    };

    const handleLayoutChanged = ({ layout: newLayout }: { layout: LayoutType }) => {
      console.log(`🎨 [Studio] Layout changed to: ${newLayout}`);
      setLayout(newLayout);
    };

    socket.on('recording-started', handleRecordingStarted);
    socket.on('recording-stopped', handleRecordingStopped);
    socket.on('layout-changed', handleLayoutChanged);

    return () => {
      socket.off('recording-started', handleRecordingStarted);
      socket.off('recording-stopped', handleRecordingStopped);
      socket.off('layout-changed', handleLayoutChanged);
    };
  }, [socket]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      leaveStudio();
    };
  }, [leaveStudio]);

  const value: StudioContextValue = {
    studioManager,
    participants,
    localStream,
    mediaStream,
    isRecording,
    layout,
    isCameraOn,
    isMicOn,
    joinStudio,
    leaveStudio,
    toggleCamera,
    toggleMic,
    startRecording,
    stopRecording,
    updateLayout,
    muteParticipant,
    startMediaStream,
    stopMediaStream,
  };

  return <StudioContext.Provider value={value}>{children}</StudioContext.Provider>;
};
