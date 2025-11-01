'use client';

import React, { createContext, useContext, useEffect, useState, ReactNode, useCallback } from 'react';
import { useSocket } from './SocketContext';
import { StudioManager } from '@/lib/webrtc/StudioManager';
import type { Participant, StudioRole, LayoutType } from '@/types/studio';

interface StudioContextValue {
  studioManager: StudioManager | null;
  participants: Map<string, Participant>;
  localStream: MediaStream | null;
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
}

const StudioContext = createContext<StudioContextValue>({
  studioManager: null,
  participants: new Map(),
  localStream: null,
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
  const [studioManager, setStudioManager] = useState<StudioManager | null>(null);
  const [participants, setParticipants] = useState<Map<string, Participant>>(new Map());
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [layout, setLayout] = useState<LayoutType>('grid-2x2');
  const [isCameraOn, setIsCameraOn] = useState(true);
  const [isMicOn, setIsMicOn] = useState(true);

  // Get user media (camera + microphone)
  const getUserMedia = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: { ideal: 30 },
        },
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          sampleRate: 48000,
        },
      });

      console.log('📹 [Studio] Got user media');
      setLocalStream(stream);
      return stream;
    } catch (error) {
      console.error('❌ [Studio] Error getting user media:', error);
      throw error;
    }
  }, []);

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
            newMap.set(socketId, { ...existing, stream: remoteStream });
          } else {
            newMap.set(socketId, {
              socketId,
              userId: socketId, // Will be updated from backend
              userName: 'Participant',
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
    if (studioManager) {
      studioManager.toggleCamera();
      setIsCameraOn((prev) => !prev);
    }
  }, [studioManager]);

  // Toggle microphone
  const toggleMic = useCallback(() => {
    if (studioManager) {
      studioManager.toggleMic();
      setIsMicOn((prev) => !prev);
    }
  }, [studioManager]);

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
  };

  return <StudioContext.Provider value={value}>{children}</StudioContext.Provider>;
};
