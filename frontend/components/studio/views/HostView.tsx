'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, useRef } from 'react';
import { useLazyQuery, useMutation } from '@apollo/client/react';
import { useResilientStudio } from '@/contexts/ResilientStudioContext';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { useMediaSettings } from '@/contexts/MediaSettingsContext';
import { useRecording } from '@/contexts/RecordingContext';
import VideoPlayer from '@/components/studio/VideoPlayer';
import VideoGrid from '@/components/studio/VideoGrid';
import InvitePeopleModal from '@/components/studio/modals/InvitePeopleModal';
import CleanStudioSettingsPanel from '@/components/studio/modals/CleanStudioSettingsPanel';
import AllSettingsModal from '@/components/studio/modals/AllSettingsModal';
import LiveStreamPanel from '@/components/studio/modals/LiveStreamPanel';
import { BrandSidebar, TextSidebar, MediaSidebar } from '@/components/studio/sidebars';
import EndSessionModal from '@/components/studio/modals/EndSessionModal';
import MediaAudioReceiver from '@/components/studio/MediaAudioReceiver';
import EmojiReactionPicker from '@/components/studio/EmojiReactionPicker';
import { FloatingEmojiContainer } from '@/components/studio/FloatingEmoji';
import Teleprompter from '@/components/studio/Teleprompter';
import ChatSidebar from '@/components/studio/ChatSidebar';
import ParticipantAudioControl from '@/components/studio/ParticipantAudioControl';
import ReconnectingOverlay from '@/components/studio/ReconnectingOverlay';
import ConnectionIndicator from '@/components/studio/ConnectionIndicator';
import RecordingIndicator from '@/components/studio/RecordingIndicator';
import { RecordingSettingsModal } from '@/components/studio/modals/RecordingSettingsModal';
import { RecordingAnalyticsModal } from '@/components/studio/modals/RecordingAnalyticsModal';
import { ErrorRecoveryModal } from '@/components/studio/modals/ErrorRecoveryModal';
import { RecordingUploadSidebar } from '@/components/studio/RecordingUploadSidebar';
import { RecordingErrorHandler, RecordingError } from '@/lib/errors/RecordingErrorHandler';
import { useDistributedRecording } from '@/hooks/useDistributedRecording';
import { useSocket } from '@/contexts/SocketContext';
import { useToast } from '@/contexts/ToastContext';
import { connectionStateManager } from '@/lib/connection/ConnectionStateManager';
import { GET_SESSION_SCRIPT, UPDATE_SESSION_SCRIPT } from '@/lib/graphql/sessions';
import '../../../app/studio/script-editor.css';
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  Volume2,
  Smile,
  Hand,
  FileText,
  Film,
  Share2,
  PhoneOff,
  Users,
  MessageCircle,
  Package,
  Type,
  Music,
  Sparkles,
  ArrowLeft,
  Settings,
  Circle,
  Plus,
  X,
  HelpCircle,
  Facebook,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Pin,
  Play,
  Zap,
  Bold,
  Italic,
  Underline,
  Monitor,
  MonitorOff
} from 'lucide-react';

interface HostViewProps {
  sessionId: string;
  role?: 'host' | 'guest' | 'producer';
}

// Hidden audio player component for non-visible remote participants
function HiddenAudioPlayer({ stream }: { stream: MediaStream | null }) {
  const audioRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !stream) return;

    audio.srcObject = stream;
    audio.play().catch(err => console.warn('Audio autoplay failed:', err));

    return () => {
      audio.srcObject = null;
    };
  }, [stream]);

  return (
    <video
      ref={audioRef}
      autoPlay
      playsInline
      muted={false}
      style={{ display: 'none' }}
    />
  );
}

export default function HostView({ sessionId, role = 'host' }: HostViewProps) {
  const isHost = role === 'host';
  const isGuest = role === 'guest';
  const router = useRouter();
  const { user, loading: userLoading } = useUserProfile();
  const { settings: mediaSettings } = useMediaSettings();
  const { socket, isConnected } = useSocket();
  const { showToast } = useToast();
  const {
    participants,
    localStream,
    isCameraOn,
    isMicOn,
    hasRaisedHand,
    isScreenSharing: contextIsScreenSharing,
    joinSession,
    leaveSession,
    toggleCamera,
    toggleMic,
    toggleRaiseHand,
    sendReaction,
    startScreenShare: contextStartScreenShare,
    stopScreenShare: contextStopScreenShare,
    isAutoRejoining, // ✅ NEW: Check if auto-rejoin is in progress
    isReconnecting, // Discord-style reconnection state
    reconnectAttempt, // Current retry attempt
    maxRetries, // Max retry attempts
    connectionState, // Connection state (idle, connecting, connected, etc.)
    connectionQuality, // Connection quality (excellent, good, fair, poor)
    connectionMetrics, // Detailed connection metrics (RTT, packet loss, etc.)
  } = useResilientStudio();

  // Recording context (separate from streaming context)
  const {
    isRecording,
    startRecording,
    stopRecording,
    pauseRecording,
    resumeRecording,
    addSourceToRecording,  // ✅ NEW: For mid-recording source addition
    recordingState,  // ✅ NEW: To check if currently recording
    currentRecording,  // ✅ NEW: For getting recordingId to broadcast
    qualitySettings,  // ✅ NEW: For broadcasting quality settings
    endSession,
    startSession: startRecordingSession,  // Renamed to avoid conflict with component state
  } = useRecording();

  const [isJoined, setIsJoined] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasJoinedRef = useRef(false);
  const isJoiningRef = useRef(false);
  const leaveStudioRef = useRef(leaveSession);
  const [selectedInviteRole, setSelectedInviteRole] = useState<'guest' | 'producer' | 'host'>('guest');

  // Modal states
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [showInvitePeople, setShowInvitePeople] = useState(false);
  const [showStudioSettings, setShowStudioSettings] = useState(false);
  const [showAllSettings, setShowAllSettings] = useState(false);
  const [showRecordingSettings, setShowRecordingSettings] = useState(false);
  const [showRecordingAnalytics, setShowRecordingAnalytics] = useState(false);
  const [showErrorRecovery, setShowErrorRecovery] = useState(false);
  const [currentError, setCurrentError] = useState<RecordingError | null>(null);
  const [errorRetryAction, setErrorRetryAction] = useState<(() => void) | null>(null);
  const [completedRecordingData, setCompletedRecordingData] = useState<{
    recordingId: string;
    startTime: number;
    endTime: number;
  } | null>(null);
  const [showSettingsPanel, setShowSettingsPanel] = useState(false);
  const [showLiveStreamPanel, setShowLiveStreamPanel] = useState(false);
  const [showInviteCard, setShowInviteCard] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<'people'>('people');
  const [showRightSidebar, setShowRightSidebar] = useState(false);
  const [showChatSidebar, setShowChatSidebar] = useState(false);

  // Distributed recording hook - connects WebSocket signaling to MediaRecorder
  const { settings: recordingSettings, updateSettings: updateRecordingSettings } = useDistributedRecording();

  // End session dropdown state (for host)
  const [showEndDropdown, setShowEndDropdown] = useState(false);

  // ✅ FIX #4.8: Track recording transition state to prevent rapid button clicks
  const [isRecordingTransitioning, setIsRecordingTransitioning] = useState(false);
  const endDropdownRef = useRef<HTMLDivElement>(null);

  // Element sidebar states
  const [showBrandSidebar, setShowBrandSidebar] = useState(false);
  const [showTextSidebar, setShowTextSidebar] = useState(false);
  const [showMediaSidebar, setShowMediaSidebar] = useState(false);

  // Join request state
  const [joinRequests, setJoinRequests] = useState<Array<{
    socketId: string;
    userId: string;
    userName: string;
    role: string;
  }>>([]);

  // Session state
  const [showEndSessionModal, setShowEndSessionModal] = useState(false);

  // Speaker selection state
  const [showSpeakerMenu, setShowSpeakerMenu] = useState(false);
  const [audioOutputDevices, setAudioOutputDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedSpeaker, setSelectedSpeaker] = useState<string>('default');

  // Reaction picker state
  const [showReactionPicker, setShowReactionPicker] = useState(false);

  // Reaction state - map of participantId -> array of active reactions
  const [participantReactions, setParticipantReactions] = useState<Map<string, Array<{ id: string; emoji: string; timestamp: number }>>>(new Map());

  // Pin state - track pinned participant
  const [pinnedParticipantId, setPinnedParticipantId] = useState<string | null>(null);
  const [carouselPage, setCarouselPage] = useState(0);

  // Script/Teleprompter state
  const [showScriptMenu, setShowScriptMenu] = useState(false);
  const [showScriptEditor, setShowScriptEditor] = useState(false);
  const [showTeleprompter, setShowTeleprompter] = useState(false);
  const [scriptContent, setScriptContent] = useState('');
  const [currentFontSize, setCurrentFontSize] = useState(14); // Default font size in px
  const scriptEditorRef = useRef<HTMLDivElement>(null);
  const saveTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Screen share state
  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(null);
  const [showShareMenu, setShowShareMenu] = useState(false);

  // Use context screen sharing state, fallback to local if needed
  const isScreenSharing = contextIsScreenSharing;

  // GraphQL hooks for script operations
  const [getScript] = useLazyQuery(GET_SESSION_SCRIPT, {
    fetchPolicy: 'network-only',
  });
  const [updateScript] = useMutation(UPDATE_SESSION_SCRIPT);

  // Toggle pin for a participant
  const togglePin = (participantId: string) => {
    setPinnedParticipantId((prev) => (prev === participantId ? null : participantId));
    setCarouselPage(0); // Reset to first page when pinning/unpinning
  };

  // Reset carousel page when pinned participant changes
  useEffect(() => {
    setCarouselPage(0);
  }, [pinnedParticipantId]);

  // Load script from backend using GraphQL
  const loadScript = async () => {
    try {
      console.log('📖 [Script] Loading script for session:', sessionId);

      const { data, error } = await getScript({
        variables: { id: sessionId },
      });

      if (error) {
        console.error('❌ [Script] GraphQL error:', error);
        return;
      }

      console.log('📖 [Script] Loaded data:', data);

      if (data?.sessionScript) {
        // Wait for ref to be available
        if (scriptEditorRef.current) {
          scriptEditorRef.current.innerHTML = data.sessionScript;
          console.log('✅ [Script] Content loaded into editor');
        } else {
          console.warn('⚠️ [Script] Editor ref not available yet');
        }
      } else {
        console.log('📖 [Script] No saved content found');
      }
    } catch (error) {
      console.error('❌ [Script] Error loading script:', error);
    }
  };

  // Load script when editor opens - with slight delay for ref
  useEffect(() => {
    if (showScriptEditor && user && scriptEditorRef.current) {
      console.log('🎬 [Script] Editor opened, loading script...');
      // Small delay to ensure ref is mounted
      setTimeout(() => {
        loadScript();
      }, 100);
    }
  }, [showScriptEditor, user, scriptEditorRef.current]);

  // Cleanup save timeout on unmount
  useEffect(() => {
    return () => {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
      }
    };
  }, []);


  // Save script to backend using GraphQL
  const saveScript = async (content: string) => {
    try {
      console.log('💾 [Script] Saving script for session:', sessionId);
      console.log('💾 [Script] Content length:', content.length);
      console.log('💾 [Script] Content preview:', content.substring(0, 100));

      const { data, errors } = await updateScript({
        variables: {
          id: sessionId,
          content,
        },
      });

      if (errors) {
        console.error('❌ [Script] GraphQL errors:', errors);
        showToast('error', 'Failed to save script', 3000);
        return;
      }

      console.log('✅ [Script] Save response:', data);
      showToast('success', 'Script saved successfully', 3000);
    } catch (error) {
      console.error('❌ [Script] Save error:', error);
      showToast('error', 'Failed to save script', 3000);
    }
  };

  // Debounced save handler
  const handleScriptChange = () => {
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
    }

    saveTimeoutRef.current = setTimeout(() => {
      if (scriptEditorRef.current) {
        const content = scriptEditorRef.current.innerHTML;
        saveScript(content);
      }
    }, 2000); // 2 second debounce
  };

  // Open teleprompter with current script content
  const handleOpenTeleprompter = async () => {
    // Get current script content from editor
    let content = scriptEditorRef.current?.innerHTML || '';

    // If no content in editor, try to load from database
    if (!content || content.trim() === '') {
      try {
        console.log('📖 [Teleprompter] Loading script from database...');
        const { data, error } = await getScript({
          variables: { id: sessionId },
        });

        if (error) {
          console.error('❌ [Teleprompter] Failed to load script:', error);
        } else if (data?.sessionScript) {
          content = data.sessionScript;
          console.log('✅ [Teleprompter] Loaded script from database');
        }
      } catch (error) {
        console.error('❌ [Teleprompter] Error loading script:', error);
      }
    }

    // Close script editor if open
    setShowScriptEditor(false);

    // Pin the local user's video
    setPinnedParticipantId('local');
    setCarouselPage(0);

    setScriptContent(content);
    setShowTeleprompter(true);
    setShowScriptMenu(false);
  };

  // Close teleprompter
  const handleCloseTeleprompter = () => {
    setShowTeleprompter(false);
    // Optionally unpin the video when closing
    // setPinnedParticipantId(null);
  };

  // Text formatting functions
  const applyFormat = (command: string, value?: string) => {
    document.execCommand(command, false, value);
    scriptEditorRef.current?.focus();
  };

  const increaseFontSize = () => {
    const newSize = Math.min(currentFontSize + 2, 32); // Max 32px
    setCurrentFontSize(newSize);
    applyFormat('fontSize', '7'); // fontSize 7 is largest, we'll override with CSS
    if (scriptEditorRef.current) {
      const selection = window.getSelection();
      if (selection && selection.rangeCount > 0) {
        const range = selection.getRangeAt(0);
        const span = document.createElement('span');
        span.style.fontSize = `${newSize}px`;
        range.surroundContents(span);
      } else {
        // Apply to entire editor if no selection
        scriptEditorRef.current.style.fontSize = `${newSize}px`;
      }
    }
  };

  const decreaseFontSize = () => {
    const newSize = Math.max(currentFontSize - 2, 10); // Min 10px
    setCurrentFontSize(newSize);
    if (scriptEditorRef.current) {
      const selection = window.getSelection();
      if (selection && selection.rangeCount > 0) {
        const range = selection.getRangeAt(0);
        const span = document.createElement('span');
        span.style.fontSize = `${newSize}px`;
        range.surroundContents(span);
      } else {
        // Apply to entire editor if no selection
        scriptEditorRef.current.style.fontSize = `${newSize}px`;
      }
    }
  };

  // Screen sharing functions
  const startScreenShare = async () => {
    try {
      console.log('🖥️ [ScreenShare] Starting screen share...');

      // Request screen share with audio
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          cursor: 'always' as any, // Show cursor in screen share
        },
        audio: true, // Include system/tab audio
      });

      console.log('✅ [ScreenShare] Screen stream obtained:', {
        streamId: stream.id,
        videoTracks: stream.getVideoTracks().length,
        audioTracks: stream.getAudioTracks().length,
      });

      setLocalScreenStream(stream);

      // Listen for when user clicks browser's stop sharing button
      stream.getVideoTracks()[0].addEventListener('ended', () => {
        console.log('🛑 [ScreenShare] User stopped sharing via browser button');
        stopScreenShare();
      });

      // ✅ FIX #4.6: Start streaming to MediaMTX via context and use returned stream
      // This prevents race condition with React state updates
      const screenStreamFromContext = await contextStartScreenShare(stream);

      // ✅ NEW: If currently recording, add screen share to active recording
      if (recordingState === 'recording') {
        try {
          // ✅ FIX #4.6: Use returned stream (not state) to avoid race condition
          await addSourceToRecording('screen', screenStreamFromContext);
          console.log('✅ [ScreenShare] Added screen share to active recording');
          showToast('info', 'Screen share added to recording', 3000);
        } catch (error) {
          console.error('❌ [ScreenShare] Failed to add to recording:', error);
          showToast('warning', 'Screen visible but not recording', 3000);
        }
      }

      // Notify backend and other participants
      if (socket) {
        socket.emit('screen-share-started', {
          sessionId,
          userId: user?.id || user?._id,
          userName: user?.name || 'Host',
        });
        console.log('📡 [ScreenShare] Notified backend of screen share start');
      }

      showToast('success', 'Screen sharing started', 3000);
    } catch (error: any) {
      console.error('❌ [ScreenShare] Failed to start screen share:', error);

      if (error.name === 'NotAllowedError') {
        showToast('error', 'Screen share permission denied', 3000);
      } else if (error.name === 'NotFoundError') {
        showToast('error', 'No screen to share', 3000);
      } else {
        showToast('error', 'Failed to start screen sharing', 3000);
      }
    }
  };

  const stopScreenShare = () => {
    console.log('🛑 [ScreenShare] Stopping screen share...');

    // Stop all tracks
    if (localScreenStream) {
      localScreenStream.getTracks().forEach(track => {
        track.stop();
        console.log('🛑 [ScreenShare] Stopped track:', track.kind);
      });
      setLocalScreenStream(null);
    }

    // Stop streaming via context
    contextStopScreenShare();

    // Notify backend and other participants
    if (socket) {
      socket.emit('screen-share-stopped', {
        sessionId,
        userId: user?.id || user?._id,
      });
      console.log('📡 [ScreenShare] Notified backend of screen share stop');
    }

    showToast('info', 'Screen sharing stopped', 3000);
  };

  // Keep leaveSession ref updated
  useEffect(() => {
    leaveStudioRef.current = leaveSession;
  }, [leaveSession]);

  // Debug: Log persisted media settings on mount
  useEffect(() => {
    console.log('💾 [Host] Loaded persisted media settings:', mediaSettings);
  }, []);

  // Debug: Log camera state changes
  useEffect(() => {
    console.log('🎥 [Host] Camera state changed:', {
      isCameraOn,
      hasStream: !!localStream,
      streamId: localStream?.id,
      videoTracks: localStream?.getVideoTracks().length,
      videoTrackEnabled: localStream?.getVideoTracks()[0]?.enabled,
    });
  }, [isCameraOn, localStream]);

  // Debug: Log mic state changes
  useEffect(() => {
    console.log('🎤 [Host] Mic state changed:', {
      isMicOn,
      hasStream: !!localStream,
      streamId: localStream?.id,
      audioTracks: localStream?.getAudioTracks().length,
      audioTrackEnabled: localStream?.getAudioTracks()[0]?.enabled,
    });
  }, [isMicOn, localStream]);

  // Reset invite card when participants join (only show when it's just the host)
  useEffect(() => {
    if (participants.size > 0) {
      setShowInviteCard(true); // Reset card visibility when participants leave
    }
  }, [participants.size]);

  // ✅ FIX #15: Detect stuck join state and redirect to setup
  useEffect(() => {
    if (isJoined || hasJoinedRef.current || isAutoRejoining || userLoading || !user || !isConnected) {
      return; // Don't monitor if already joined or not ready
    }

    // Start monitoring after 10 seconds
    const stuckDetectionTimeout = setTimeout(() => {
      // Check if we're stuck in "skipped" state due to stale ConnectionStateManager
      if (
        !hasJoinedRef.current &&
        !isJoiningRef.current &&
        (connectionStateManager.isJoining() || connectionStateManager.isInSession(sessionId))
      ) {
        console.warn('⚠️ [Host] Detected stale join state - clearing and redirecting to setup');
        console.warn('⚠️ [Host] State:', {
          globalJoining: connectionStateManager.isJoining(),
          inSession: connectionStateManager.isInSession(sessionId),
          hasJoined: hasJoinedRef.current,
          isJoining: isJoiningRef.current
        });

        // Clear stale state
        connectionStateManager.leave().catch(console.error);

        // Redirect to setup page
        router.push(`/studio/setup/${sessionId}`);
      }
    }, 10000); // 10 second timeout

    return () => clearTimeout(stuckDetectionTimeout);
  }, [sessionId, isJoined, user, userLoading, isConnected, isAutoRejoining, router]);

  // Join studio on mount with config from setup
  useEffect(() => {
    // Don't do anything if already joined/joining or while user data is loading
    // ✅ Wait for socket to be connected before joining
    // ✅ Don't auto-join if auto-rejoin is already handling it
    // ✅ WEBRTC FIX: Check ConnectionStateManager for global join state
    if (
      hasJoinedRef.current ||
      isJoiningRef.current ||
      userLoading ||
      !user ||
      !isConnected ||
      isAutoRejoining ||
      connectionStateManager.isJoining() || // ← NEW: Global join check
      connectionStateManager.isInSession(sessionId) // ← NEW: Already in session check
    ) {
      console.log('⏸️ [Host] Skipping autoJoin:', {
        hasJoined: hasJoinedRef.current,
        isJoining: isJoiningRef.current,
        userLoading,
        hasUser: !!user,
        isConnected,
        isAutoRejoining, // ✅ NEW: Prevent duplicate join when auto-rejoin is active
        globalJoining: connectionStateManager.isJoining(), // ✅ WEBRTC FIX
        inSession: connectionStateManager.isInSession(sessionId) // ✅ WEBRTC FIX
      });
      return;
    }

    console.log('▶️ [Host] Running autoJoin effect');
    isJoiningRef.current = true;

    const autoJoin = async () => {
      try {
        console.log('🚀 [Host] Starting autoJoin...');

        // Get config from sessionStorage (set in setup page)
        const configStr = sessionStorage.getItem('studio_setup_config');
        const config = configStr ? JSON.parse(configStr) : null;
        const userName = config?.userName || user.name || user.username || 'Host';

        console.log('📋 [Host] Config from setup:', { config, userName });

        // ✅ FIX: Add timeout wrapper to prevent infinite hang
        const joinWithTimeout = async <T,>(promise: Promise<T>, timeoutMs: number, name: string): Promise<T> => {
          return Promise.race([
            promise,
            new Promise<T>((_, reject) =>
              setTimeout(() => reject(new Error(`${name} timed out after ${timeoutMs}ms`)), timeoutMs)
            )
          ]);
        };

        // Join session with config (using MediaMTX) - 30 second timeout
        console.log(`🎬 [${role}] Calling joinSession...`);
        await joinWithTimeout(
          joinSession(
            sessionId,
            user.id || user._id || 'test-user',
            userName,
            role
          ),
          30000,
          'joinSession'
        );
        console.log('✅ [Host] joinSession completed');

        // 🔧 FIX: Initialize RecordingContext session - 15 second timeout
        try {
          console.log('📹 [Host] Initializing RecordingContext session...');
          // Use sessionId as projectId (will auto-create project if needed)
          await joinWithTimeout(
            startRecordingSession(sessionId, sessionId),
            15000,
            'startRecordingSession'
          );
          console.log('✅ [Host] RecordingContext session initialized');
        } catch (err: any) {
          console.error('❌ [Host] Failed to initialize recording session:', err);
          // Don't fail the entire join if recording init fails - continue anyway
          console.log('⚠️ [Host] Continuing to join studio despite recording init failure');
        }

        hasJoinedRef.current = true;
        setIsJoined(true);
        isJoiningRef.current = false; // ✅ FIX: Reset joining flag after successful join
        console.log('✅ [Host] Set isJoined to true');

        // Clear config after use
        sessionStorage.removeItem('studio_setup_config');

        // ✅ Clear auto-rejoin data since we just manually joined
        // This prevents auto-rejoin from triggering again
        localStorage.removeItem('opus_studio_last_session');

        console.log('✅ [Host] Join complete!');
      } catch (err: any) {
        console.error('❌ [Host] Failed to join studio:', err);
        isJoiningRef.current = false;

        // ✅ FIX #15: Redirect to setup page on join failure (instead of showing stuck error state)
        console.log('🔄 [Host] Redirecting to setup page due to join failure...');
        showToast('Failed to join studio. Redirecting to setup...', 'error');

        // Clear stale ConnectionStateManager state
        connectionStateManager.leave().catch(console.error);

        // Redirect after short delay to show toast
        setTimeout(() => {
          router.push(`/studio/setup/${sessionId}`);
        }, 1500);
      }
    };

    autoJoin();
  }, [user, userLoading, isConnected, isAutoRejoining, joinSession, sessionId, role, router, showToast]); // ✅ Added router and showToast for redirect on failure

  // Listen for join requests from guests
  useEffect(() => {
    if (!socket) return;

    const handleJoinRequest = (data: any) => {
      console.log('🚪 [Host] Received join request:', data);
      setJoinRequests(prev => [...prev, data]);
    };

    const handleJoinRequestRemoved = (data: { socketId: string }) => {
      console.log('🧹 [Host] Join request removed:', data.socketId);
      setJoinRequests(prev => prev.filter(r => r.socketId !== data.socketId));
    };

    socket.on('join-request', handleJoinRequest);
    socket.on('join-request-removed', handleJoinRequestRemoved);

    return () => {
      socket.off('join-request', handleJoinRequest);
      socket.off('join-request-removed', handleJoinRequestRemoved);
    };
  }, [socket]);

  // Listen for timeout removal - redirect if it's us
  useEffect(() => {
    if (!socket || !user) return;

    const handleTimeoutRemoval = (data: { socketId: string; userId: string }) => {
      console.log('⏱️ [Host] Participant timeout-removed:', data);

      // Handle undefined userId for guests
      if (!data.userId) {
        console.warn('⚠️ [Host] Timeout removal event missing userId');
        return;
      }

      // Check if WE were removed
      if (data.userId === user?.id || data.userId === user?._id) {
        console.log('❌ [Host] WE were removed from session after timeout');

        // Show toast notification
        showToast('error', 'Connection lost - You were removed from the session', 5000);

        // Redirect to dashboard after 2 seconds
        setTimeout(async () => {
          try {
            await router.push('/dashboard');
          } catch (error) {
            console.error('❌ [Host] Failed to redirect to dashboard:', error);
            // Fallback: reload page to dashboard
            window.location.href = '/dashboard';
          }
        }, 2000);
      }
    };

    socket.on('participant-timeout-removed', handleTimeoutRemoval);

    return () => {
      socket.off('participant-timeout-removed', handleTimeoutRemoval);
    };
  }, [socket, user, router, showToast]);

  // Listen for reactions from all participants
  useEffect(() => {
    if (!socket) return;

    // Maximum number of simultaneous reactions per participant
    const MAX_REACTIONS_PER_PARTICIPANT = 15;

    const handleReaction = (data: { socketId: string; emoji: string }) => {
      console.log('😊 [Host] Received reaction:', data);

      // Map socketId to participant ID (use 'local' for own reactions)
      const participantId = data.socketId === socket.id ? 'local' : data.socketId;

      const reactionId = `${Date.now()}-${Math.random()}`;
      const newReaction = {
        id: reactionId,
        emoji: data.emoji,
        timestamp: Date.now(),
      };

      setParticipantReactions((prev) => {
        const updated = new Map(prev);
        const existing = updated.get(participantId) || [];

        // Limit to MAX_REACTIONS to prevent performance degradation
        // Remove oldest reactions if we exceed the limit
        const limitedReactions = existing.length >= MAX_REACTIONS_PER_PARTICIPANT
          ? existing.slice(-(MAX_REACTIONS_PER_PARTICIPANT - 1))
          : existing;

        const newReactions = [...limitedReactions, newReaction];
        console.log(`📊 [Host] Adding reaction for ${participantId}:`, {
          emoji: data.emoji,
          currentCount: existing.length,
          newCount: newReactions.length,
          reactions: newReactions.map(r => r.emoji)
        });

        updated.set(participantId, newReactions);
        return updated;
      });

      // Backup cleanup - Framer Motion onAnimationComplete is the primary cleanup
      setTimeout(() => {
        setParticipantReactions((prev) => {
          const updated = new Map(prev);
          const reactions = updated.get(participantId) || [];
          const filtered = reactions.filter(r => r.id !== reactionId);
          console.log(`🧹 [Host] Timeout cleanup for ${participantId}:`, {
            before: reactions.length,
            after: filtered.length
          });
          updated.set(participantId, filtered);
          return updated;
        });
      }, 21000); // 21 seconds - buffer for longest animation (20s)
    };

    socket.on('participant-reaction', handleReaction);

    return () => {
      socket.off('participant-reaction', handleReaction);
    };
  }, [socket]);

  // Listen for screen share events from other participants
  useEffect(() => {
    if (!socket) return;

    const handleScreenShareStarted = (data: {
      socketId: string;
      userId: string;
      userName: string;
    }) => {
      console.log('🖥️ [Host] Participant started screen sharing:', data);

      // Don't show notification for own screen share
      if (data.socketId !== socket.id) {
        showToast('info', `${data.userName} started screen sharing`, 3000);
      }

      // TODO: Later we'll handle WebRTC peer connection for screen stream
    };

    const handleScreenShareStopped = (data: {
      socketId: string;
      userId: string;
    }) => {
      console.log('🛑 [Host] Participant stopped screen sharing:', data);

      // Don't show notification for own screen share
      if (data.socketId !== socket.id) {
        showToast('info', 'Screen sharing stopped', 3000);
      }

      // TODO: Later we'll remove the screen stream from display
    };

    socket.on('participant-screen-share-started', handleScreenShareStarted);
    socket.on('participant-screen-share-stopped', handleScreenShareStopped);

    return () => {
      socket.off('participant-screen-share-started', handleScreenShareStarted);
      socket.off('participant-screen-share-stopped', handleScreenShareStopped);
    };
  }, [socket, showToast]);

  // Close speaker menu when clicking outside
  useEffect(() => {
    if (!showSpeakerMenu) return;

    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      // Check if click is outside the speaker menu
      if (!target.closest('.speaker-menu-container')) {
        setShowSpeakerMenu(false);
      }
    };

    document.addEventListener('click', handleClickOutside);
    return () => document.removeEventListener('click', handleClickOutside);
  }, [showSpeakerMenu]);

  // Close share menu when clicking outside
  useEffect(() => {
    if (!showShareMenu) return;

    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      // Check if click is outside the share menu
      if (!target.closest('.share-menu-container')) {
        setShowShareMenu(false);
      }
    };

    document.addEventListener('click', handleClickOutside);
    return () => document.removeEventListener('click', handleClickOutside);
  }, [showShareMenu]);

  // Enumerate audio output devices on mount
  useEffect(() => {
    const getAudioOutputDevices = async () => {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const audioOutputs = devices.filter(device => device.kind === 'audiooutput');
        setAudioOutputDevices(audioOutputs);
        console.log('🔊 [Speaker] Available audio output devices:', audioOutputs);
      } catch (error) {
        console.error('❌ [Speaker] Error enumerating audio devices:', error);
      }
    };

    getAudioOutputDevices();

    // Listen for device changes
    navigator.mediaDevices.addEventListener('devicechange', getAudioOutputDevices);

    return () => {
      navigator.mediaDevices.removeEventListener('devicechange', getAudioOutputDevices);
    };
  }, []);

  // Handler to select speaker device
  const handleSelectSpeaker = async (deviceId: string) => {
    try {
      setSelectedSpeaker(deviceId);
      console.log('🔊 [Speaker] Selecting audio output device:', deviceId);

      // Apply to all video elements
      const videoElements = document.querySelectorAll('video');
      for (const video of videoElements) {
        if (typeof (video as any).setSinkId === 'function') {
          await (video as any).setSinkId(deviceId);
          console.log('✅ [Speaker] Applied to video element');
        }
      }

      setShowSpeakerMenu(false);
    } catch (error) {
      console.error('❌ [Speaker] Error setting audio output device:', error);
    }
  };

  // Handler to approve join request
  const handleApproveJoinRequest = (socketId: string) => {
    console.log('✅ [Host] Approving join request:', socketId);
    socket?.emit('approve-join-request', { sessionId: sessionId, socketId });
    setJoinRequests(prev => prev.filter(r => r.socketId !== socketId));
  };

  // Handler to reject join request
  const handleRejectJoinRequest = (socketId: string) => {
    console.log('❌ [Host] Rejecting join request:', socketId);
    socket?.emit('reject-join-request', { sessionId: sessionId, socketId });
    setJoinRequests(prev => prev.filter(r => r.socketId !== socketId));
  };

  // End session
  const handleEndSession = () => {
    console.log('⏹️ [Host] Ending session');
    socket?.emit('end-session', sessionId);

    // Leave studio and redirect
    leaveStudioRef.current();
    router.push('/dashboard');
  };

  // ✅ PHASE 2 ENHANCEMENT #4: Enhanced error handling helper
  const showEnhancedError = (error: Error | string, context: string, retryAction?: () => void) => {
    const enhancedError = RecordingErrorHandler.handleError(error, context);
    const toastMessage = RecordingErrorHandler.formatForToast(enhancedError);

    // Show toast for quick feedback
    const toastType = enhancedError.severity === 'warning' ? 'warning' : 'error';
    showToast(toastMessage.message, toastType);

    // Set error for detailed modal
    setCurrentError(enhancedError);
    setErrorRetryAction(() => retryAction || null);
    setShowErrorRecovery(true);

    console.error(`[${context}]`, enhancedError);
  };

  // Recording controls
  const handleStartRecording = async () => {
    // ✅ FIX #4.8: Prevent rapid clicks
    setIsRecordingTransitioning(true);

    try {
      console.log('🔴 [Host] Starting recording for session:', sessionId);

      // ✅ FIX: Prepare streams for recording (handle camera/mic off scenarios)
      const streams: any = {};

      // Add local camera stream ONLY if camera is actually enabled
      // Check both: stream exists AND video track exists AND is enabled
      if (localStream && isCameraOn) {
        const videoTrack = localStream.getVideoTracks()[0];
        if (videoTrack && videoTrack.enabled) {
          streams.camera = localStream;
          console.log('[Host] 📹 Adding camera stream to recording (camera ON)');
        } else {
          console.log('[Host] ⚠️ Camera stream exists but video track disabled, skipping');
        }
      } else {
        console.log('[Host] ℹ️ Camera OFF - not recording video');
      }

      // Add screen share stream if active
      if (contextIsScreenSharing && localScreenStream) {
        streams.screen = localScreenStream;
        console.log('[Host] 🖥️ Adding screen share stream to recording');
      }

      // ✅ FIX: Create audio-only stream ONLY if mic is actually enabled
      // Check both: stream exists AND audio track exists AND is enabled
      if (localStream && isMicOn) {
        const audioTracks = localStream.getAudioTracks();
        const audioTrack = audioTracks[0];
        if (audioTrack && audioTrack.enabled) {
          streams.audio = new MediaStream([audioTrack]);
          console.log('[Host] 🎤 Adding audio stream to recording (mic ON)');
        } else {
          console.log('[Host] ⚠️ Audio track exists but disabled, skipping');
        }
      } else {
        console.log('[Host] ℹ️ Mic OFF - not recording audio');
      }

      // ✅ FIX: Validate that we have at least one stream to record
      const hasStreams = Object.keys(streams).length > 0;
      if (!hasStreams) {
        throw new Error('Cannot start recording: Please enable camera or microphone first');
      }

      console.log('[Host] 📊 Streams prepared for recording:', {
        camera: !!streams.camera,
        screen: !!streams.screen,
        audio: !!streams.audio,
        totalStreams: Object.keys(streams).length
      });

      // Start recording locally (creates recording with ID)
      const recording = await startRecording(streams);

      // ✅ Emit to server to broadcast to all participants (distributed recording)
      // Use returned recording object to avoid React state timing issues
      if (socket && recording) {
        socket.emit('start-recording', {
          sessionId,
          recordingId: recording.id,  // ✅ Use returned object, not state
          recommendedQuality: {
            videoQuality: qualitySettings.videoQuality,
            audioQuality: qualitySettings.audioQuality,
          },
        });
        console.log('[Host] 📡 Broadcast recording start to all participants with ID:', recording.id);
      }

      showToast('Recording started', 'success');
    } catch (err: any) {
      console.error('❌ [Host] Failed to start recording:', err);
      // ✅ PHASE 2 ENHANCEMENT #4: Enhanced error with recovery suggestions
      showEnhancedError(err, 'Start Recording', () => handleStartRecording());
    } finally {
      // ✅ FIX #4.8: Re-enable buttons after transition
      setIsRecordingTransitioning(false);
    }
  };

  const handleStopRecording = async () => {
    // ✅ FIX #4.8: Prevent rapid clicks
    setIsRecordingTransitioning(true);

    try {
      console.log('⏹️ [Host] Stopping recording');

      // Get recording data before stopping (will be cleared after stop)
      const recordingId = currentRecording?.id;
      const recordingStartTime = currentRecording?.createdAt || Date.now();

      // ✅ FIX #13: Host stops recording with finalization (shouldFinalize=true)
      // This ensures ONLY the host calls backend finalization, not participants
      await stopRecording(true);

      // ✅ PHASE 2 ENHANCEMENT #3: Save recording data for analytics
      if (recordingId) {
        setCompletedRecordingData({
          recordingId,
          startTime: recordingStartTime,
          endTime: Date.now(),
        });
      }

      // ✅ Emit to server to broadcast to all participants (distributed recording)
      if (socket && recordingId) {
        socket.emit('stop-recording', {
          sessionId,
          recordingId,
        });
        console.log('[Host] 📡 Broadcast recording stop to all participants');
      }

      showToast('Recording stopped', 'success');
    } catch (err: any) {
      console.error('❌ [Host] Failed to stop recording:', err);
      // ✅ PHASE 2 ENHANCEMENT #4: Enhanced error with recovery suggestions
      showEnhancedError(err, 'Stop Recording', () => handleStopRecording());
    } finally {
      // ✅ FIX #4.8: Re-enable buttons after transition
      setIsRecordingTransitioning(false);
    }
  };

  // Handle browser refresh/close
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (participants.size > 0) {
        e.preventDefault();
        e.returnValue = 'If you leave, the session will end for all participants. Are you sure?';
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [participants.size]);

  // ✅ PHASE 2 ENHANCEMENT #3: Show analytics modal when recording uploads complete
  useEffect(() => {
    const { uploadQueueManager } = require('@/lib/upload/UploadQueueManager');

    const handleRecordingComplete = (completedRecordingId: string) => {
      console.log('[Host] Recording upload complete:', completedRecordingId);

      // Show analytics if this is the completed recording
      if (completedRecordingData && completedRecordingData.recordingId === completedRecordingId) {
        showToast('All uploads complete! View your recording analytics.', 'success');
        setShowRecordingAnalytics(true);
      }
    };

    const unsubscribe = uploadQueueManager.onRecordingComplete(handleRecordingComplete);
    return () => unsubscribe();
  }, [completedRecordingData]);

  // Cleanup on unmount only
  useEffect(() => {
    return () => {
      console.log('🧹 [Host] Cleanup running on unmount');

      // Stop screen sharing if active
      if (localScreenStream) {
        console.log('🧹 [Host] Stopping screen share on unmount');
        localScreenStream.getTracks().forEach(track => track.stop());
      }

      if (hasJoinedRef.current) {
        console.log('🧹 [Host] Leaving studio on unmount');
        leaveStudioRef.current();
        hasJoinedRef.current = false;
      }
    };
    // Empty dependency array - only run on unmount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Click outside to close script menu
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as HTMLElement;

      // Check if click is outside the script menu container
      if (showScriptMenu && !target.closest('.script-menu-container')) {
        setShowScriptMenu(false);
      }
    };

    // Only add listener when menu is open
    if (showScriptMenu) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [showScriptMenu]);

  // Click outside to close end session dropdown
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (endDropdownRef.current && !endDropdownRef.current.contains(event.target as Node)) {
        setShowEndDropdown(false);
      }
    };

    if (showEndDropdown) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [showEndDropdown]);

  if (error) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-black">
        <div className="text-center">
          <div className="text-red-500 text-xl mb-4">⚠️ {error}</div>
          <button
            onClick={() => window.location.reload()}
            className="px-6 py-2 bg-blue-500 text-white rounded-lg hover:bg-blue-600"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!isJoined) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-black">
        <div className="text-center">
          <div className="w-16 h-16 border-4 border-blue-500 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-white text-lg">Joining studio...</p>
          {error && (
            <div className="mt-4 p-4 bg-red-500/20 border border-red-500 rounded-lg max-w-md mx-auto">
              <p className="text-red-300 text-sm">{error}</p>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Debug: Log rendering state
  console.log('🎬 [Host] Rendering session view:', {
    isJoined,
    hasLocalStream: !!localStream,
    localStreamId: localStream?.id,
    isCameraOn,
    isMicOn,
    participantsCount: participants.size,
    videoTracks: localStream?.getVideoTracks().length,
    audioTracks: localStream?.getAudioTracks().length,
    videoEnabled: localStream?.getVideoTracks()[0]?.enabled,
    audioEnabled: localStream?.getAudioTracks()[0]?.enabled,
  });

  const handleLeave = () => {
    // Show confirmation modal if there are participants
    if (participants.size > 0) {
      setShowEndSessionModal(true);
    } else {
      // Just leave if no participants
      leaveSession();
      router.push('/dashboard');
    }
  };

  return (
    <div className="flex h-screen bg-opus-dark-900 relative overflow-hidden">
      {/* Media Audio Receiver - Plays media audio streams in background */}
      <MediaAudioReceiver />

      {/* ✅ AUDIO ARCHITECTURE: Participant Audio Controls (hidden audio elements) */}
      {/* Remote participants' camera streams (mic audio) - NOT local user */}
      {Array.from(participants.values()).map((p: any) => (
        <ParticipantAudioControl
          key={`audio-camera-${p.socketId || p.userId}`}
          sourceId={`${p.socketId || p.userId}-camera`}
          stream={p.stream}
          isMicOn={p.isMicOn} // ✅ Pass participant's mic state for mute-by-default behavior
        />
      ))}

      {/* Remote participants' screen share streams (screen audio) - NOT local user */}
      {Array.from(participants.values())
        .filter((p: any) => p.isScreenSharing && p.screenStream)
        .map((p: any) => (
          <ParticipantAudioControl
            key={`audio-screen-${p.socketId || p.userId}`}
            sourceId={`${p.socketId || p.userId}-screen`}
            stream={p.screenStream}
          />
        ))}

      {/* Background Glow Effects */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-0 left-1/4 w-96 h-96 bg-opus-purple-600/20 rounded-full filter blur-3xl"></div>
        <div className="absolute bottom-0 right-1/4 w-96 h-96 bg-opus-gold-500/10 rounded-full filter blur-3xl"></div>
        <div className="absolute top-1/2 left-1/2 w-96 h-96 bg-opus-purple-600/10 rounded-full filter blur-3xl"></div>
      </div>
      {/* Right Sidebar - Position Fixed */}
      <div className="fixed right-0 top-1/2 -translate-y-1/2 w-14 bg-opus-dark-900/80 backdrop-blur-xl border-l border-white/10 flex flex-col items-center py-5 gap-5 z-50 rounded-l-2xl shadow-2xl">
        <button
          onClick={() => {
            setShowRightSidebar(true);
            setSidebarTab('people');
          }}
          className={`flex flex-col items-center gap-0.5 transition-colors relative ${
            showRightSidebar && sidebarTab === 'people' ? 'text-opus-purple-400' : 'text-gray-500 hover:text-white'
          }`}
        >
          <Users className="w-4 h-4" />
          <span className="text-[9px]">People</span>
          {isHost && joinRequests.length > 0 && (
            <span className="absolute -top-1 -right-1 w-4 h-4 bg-red-600 text-white text-[10px] font-bold rounded-full flex items-center justify-center">
              {joinRequests.length}
            </span>
          )}
        </button>
        <button
          onClick={() => setShowChatSidebar(!showChatSidebar)}
          className={`flex flex-col items-center gap-0.5 transition-colors ${
            showChatSidebar ? 'text-opus-purple-400' : 'text-gray-500 hover:text-white'
          }`}
        >
          <MessageCircle className="w-4 h-4" />
          <span className="text-[9px]">Chat</span>
        </button>
        {/* Host-only sidebar items */}
        {isHost && (
          <>
            <button
              onClick={() => setShowBrandSidebar(true)}
              className={`flex flex-col items-center gap-0.5 transition-colors ${
                showBrandSidebar ? 'text-opus-purple-400' : 'text-gray-500 hover:text-white'
              }`}
            >
              <Package className="w-4 h-4" />
              <span className="text-[9px]">Brand</span>
            </button>
            <button
              onClick={() => setShowTextSidebar(true)}
              className={`flex flex-col items-center gap-0.5 transition-colors ${
                showTextSidebar ? 'text-opus-purple-400' : 'text-gray-500 hover:text-white'
              }`}
            >
              <Type className="w-4 h-4" />
              <span className="text-[9px]">Text</span>
            </button>
            <button
              onClick={() => setShowMediaSidebar(true)}
              className={`flex flex-col items-center gap-0.5 transition-colors ${
                showMediaSidebar ? 'text-opus-purple-400' : 'text-gray-500 hover:text-white'
              }`}
            >
              <Music className="w-4 h-4" />
              <span className="text-[9px]">Media</span>
            </button>
          </>
        )}
      </div>

      {/* Main Content Area - Changed to flex row to accommodate sidebar */}
      <div className="flex-1 flex relative z-10">
        {/* Left: Video and controls area */}
        <div className="flex-1 flex flex-col min-h-0">
        {/* Reconnection Banner - Shows when local user loses connection */}
        {isJoined && !isConnected && (
          <div className="h-12 bg-opus-purple-600 flex items-center justify-center gap-3 relative z-20">
            <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
            <span className="text-white font-semibold">Connection lost - Reconnecting...</span>
          </div>
        )}


        {/* 1. Top Navbar - Fixed height */}
        <div className="h-20 bg-opus-dark-900/50 backdrop-blur-xl border-b border-white/5 relative z-10">
          <div className="h-full px-8 py-4 flex items-center justify-between">
            <div className="flex items-center gap-4">
              <button
                onClick={() => router.push('/dashboard')}
                className="text-gray-400 hover:text-white transition-colors"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>

              {/* Opus Icon and Studio Name */}
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-opus-purple-600 to-opus-gold-500 flex items-center justify-center shadow-lg relative overflow-hidden">
                  <div className="absolute inset-0 bg-gradient-to-br from-white/20 to-transparent" />
                  <svg className="w-5 h-5 text-white relative z-10" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3" />
                  </svg>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-bold gradient-text">Opus</span>
                  <span className="text-gray-400">|</span>
                  <span className="text-gray-300">{user?.name || 'Bhupesh Chikara'}'s studio</span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-3">
              {/* Host-only: Social Media Icons and Invite */}
              {isHost && (
                <>
                  <button
                    className="w-9 h-9 rounded-full bg-blue-600 hover:bg-blue-700 flex items-center justify-center text-white transition-colors"
                    title="Facebook"
                  >
                    <Facebook className="w-4 h-4" />
                  </button>
                  <button
                    className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-colors"
                    title="Custom Platform"
                  >
                    <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M12 2L2 7v10c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V7l-10-5z"/>
                    </svg>
                  </button>
                  <button
                    onClick={() => setShowLiveStreamPanel(true)}
                    className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-colors"
                    title="Add streaming destination"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </>
              )}

              <button
                className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-colors"
                title="Help"
              >
                <HelpCircle className="w-4 h-4" />
              </button>

              <button
                onClick={() => setShowStudioSettings(true)}
                className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-colors"
                title="Settings"
              >
                <Settings className="w-4 h-4" />
              </button>

              {isHost && (
                <button
                  onClick={() => setShowInvitePeople(true)}
                  className="px-4 py-2 bg-[#7c3aed] hover:bg-[#6d28d9] text-white text-sm font-medium rounded-lg transition-colors"
                >
                  Invite
                </button>
              )}
            </div>
          </div>
        </div>

        {/* 2. Camera View + Layout Panel - Calculated height (100vh - navbar - bottom bar) */}
        <div className="flex-1 flex flex-col min-h-0">
          {/* Script Editor Panel - Shows above video when active */}
          {showScriptEditor && (
            <div className="h-auto bg-gray-900/50 backdrop-blur-xl px-8 py-3 max-w-[85%] mx-auto w-full">
              {/* Formatting toolbar */}
              <div className="flex items-center gap-2 mb-2">
                {/* Font size controls */}
                <button
                  onClick={decreaseFontSize}
                  className="px-1.5 py-0.5 text-white hover:bg-white/10 rounded text-xs font-medium"
                  title="Decrease font size"
                >
                  A-
                </button>
                <button
                  onClick={increaseFontSize}
                  className="px-1.5 py-0.5 text-white hover:bg-white/10 rounded text-xs font-medium"
                  title="Increase font size"
                >
                  A+
                </button>

                <div className="w-px h-4 bg-white/20"></div>

                {/* Text formatting */}
                <button
                  onClick={() => applyFormat('bold')}
                  className="w-6 h-6 flex items-center justify-center text-white hover:bg-white/10 rounded"
                  title="Bold"
                >
                  <Bold className="w-3 h-3" />
                </button>
                <button
                  onClick={() => applyFormat('italic')}
                  className="w-6 h-6 flex items-center justify-center text-white hover:bg-white/10 rounded"
                  title="Italic"
                >
                  <Italic className="w-3 h-3" />
                </button>
                <button
                  onClick={() => applyFormat('underline')}
                  className="w-6 h-6 flex items-center justify-center text-white hover:bg-white/10 rounded"
                  title="Underline"
                >
                  <Underline className="w-3 h-3" />
                </button>

                {/* Teleprompter button - pushed to the right */}
                <button
                  onClick={handleOpenTeleprompter}
                  className="flex items-center gap-2 px-3 py-1 bg-white/5 hover:bg-white/10 rounded-lg text-white transition-all ml-auto"
                >
                  <Play className="w-3 h-3" />
                  <span className="text-xs font-medium">Teleprompter</span>
                  <Zap className="w-2.5 h-2.5 text-green-400" />
                </button>
              </div>

              {/* Script editor - contentEditable */}
              <div
                ref={scriptEditorRef}
                contentEditable
                onInput={handleScriptChange}
                className="w-full h-36 bg-gray-800/50 border border-white/10 rounded-lg px-3 py-2 text-sm text-white outline-none focus:border-opus-purple-600 transition-colors overflow-y-auto"
                style={{ fontSize: `${currentFontSize}px` }}
                suppressContentEditableWarning
                data-placeholder="Start typing your script here..."
              />
            </div>
          )}

          {/* Video Area */}
          <div className="flex-1 relative flex items-center justify-center px-6 py-6 min-h-0">
            {/* Video Grid */}
            <div className={`relative w-full h-full ${showScriptEditor ? 'max-w-[75%]' : 'max-w-[85%]'} max-h-full mx-auto transition-all duration-300`}>
              {(() => {
                // Build all participants list
                const allParticipants = [
                  // Host camera (local)
                  {
                    id: 'local',
                    name: user?.name || 'Host',
                    stream: localStream,
                    isCameraOn,
                    isMicOn,
                    hasRaisedHand,
                    // ✅ FIX: Don't show 'connecting' when user intentionally turned off camera/mic
                    // Only show 'connecting' when trying to get stream (camera or mic is on but no stream yet)
                    connectionState: (!isCameraOn && !isMicOn) ? 'connected' : (localStream ? 'connected' : 'connecting'),
                  },
                  // Add invite card as second participant if shown and no real participants (host only)
                  ...(isHost && showInviteCard && participants.size === 0 ? [{
                    id: 'invite-card',
                    name: 'Invite People',
                    stream: null,
                    isCameraOn: false,
                    isMicOn: false,
                    connectionState: 'connected', // Invite card is not a real participant, just UI
                  }] : []),
                  // Real remote participants
                  ...Array.from(participants.values()).map((p: any) => ({
                    id: p.socketId || p.userId || 'unknown',
                    name: p.userName || 'Guest',
                    stream: p.stream,
                    screenStream: null, // Don't show screen here, it's in separate tiles below
                    isCameraOn: p.isCameraOn,
                    isMicOn: p.isMicOn,
                    hasRaisedHand: p.hasRaisedHand || false,
                    // ✅ FIX: Use participant's actual connectionState from context (set when stream arrives)
                    // Don't override it based on stream existence - context manages state properly
                    connectionState: p.connectionState || 'connecting',
                    reconnectingSince: p.reconnectingSince,
                  })),
                  // Screen share tiles (separate from camera feeds)
                  // ✅ DISCORD PATTERN: Show tile immediately when isScreenSharing=true, even if stream not ready yet
                  ...Array.from(participants.values())
                    .filter((p: any) => p.isScreenSharing === true)
                    .map((p: any) => {
                      // Check if screen share has audio tracks AND they're enabled
                      const audioTracks = p.screenStream?.getAudioTracks() || [];
                      const hasScreenAudio = audioTracks.length > 0 && audioTracks[0]?.enabled !== false;

                      return {
                        id: `${p.socketId || p.userId}-screen`,
                        name: `${p.userName || 'Guest'}'s Screen`,
                        stream: p.screenStream, // May be null initially (will show loading state)
                        screenStream: p.screenStream, // Mark as screen share
                        isCameraOn: true, // Screen is always "on" when streaming
                        isMicOn: hasScreenAudio, // Dynamically detect if screen share includes audio and is enabled
                        hasRaisedHand: false,
                        // ✅ FIX: For screen share, show 'connecting' until stream arrives
                        connectionState: p.screenStream ? 'connected' : 'connecting',
                        isScreenShareTile: true, // Special flag
                        originalParticipantId: p.socketId || p.userId,
                      };
                    }),
                  // Screen share from local user (if sharing)
                  ...(isScreenSharing && localScreenStream ? (() => {
                    // Check if local screen share has audio tracks AND they're enabled
                    const audioTracks = localScreenStream.getAudioTracks() || [];
                    const hasScreenAudio = audioTracks.length > 0 && audioTracks[0]?.enabled !== false;

                    return [{
                      id: 'local-screen',
                      name: 'Your Screen',
                      stream: localScreenStream,
                      screenStream: localScreenStream,
                      isCameraOn: true,
                      isMicOn: hasScreenAudio, // Dynamically detect if screen share includes audio and is enabled
                      hasRaisedHand: false,
                      connectionState: 'connected', // Local screen is always connected (we have the stream)
                      isScreenShareTile: true,
                      originalParticipantId: 'local',
                    }];
                  })() : []),
                  // TESTING: Dummy participants disabled - enable for UI testing
                  // ...Array.from({ length: 24 }).map((_, i) => ({
                  //   id: `dummy-${i}`,
                  //   name: `Test User ${i + 1}`,
                  //   stream: null,
                  //   isCameraOn: i % 3 !== 0,
                  //   isMicOn: i % 2 === 0,
                  //   hasRaisedHand: i % 7 === 0,
                  // })),
                ];

                // Check if there's a pinned participant
                const pinnedParticipant = pinnedParticipantId
                  ? allParticipants.find(p => p.id === pinnedParticipantId)
                  : null;

                const otherParticipants = pinnedParticipant
                  ? allParticipants.filter(p => p.id !== pinnedParticipantId)
                  : allParticipants;

                // Debug: Log pinned state
                if (pinnedParticipant) {
                  console.log('📌 [Pin] Pinned participant:', {
                    id: pinnedParticipant.id,
                    name: pinnedParticipant.name,
                    totalParticipants: allParticipants.length,
                    othersCount: otherParticipants.length,
                    pinnedIdInOthers: otherParticipants.some(p => p.id === pinnedParticipantId)
                  });
                }

                const renderVideoTile = (participant: any, index: number) => {
                  // Special rendering for invite card
                  if (participant.id === 'invite-card') {
                    return (
                      <div className="w-full h-full bg-white/5 backdrop-blur-xl rounded-2xl shadow-2xl flex flex-col border border-white/10 overflow-hidden relative">
                  {/* Close button */}
                  <button
                    onClick={() => setShowInviteCard(false)}
                    className="absolute top-3 right-3 w-8 h-8 flex items-center justify-center text-gray-500 hover:text-white transition-colors rounded-full hover:bg-white/5 z-10"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>

                  <div className="p-4 md:p-6 overflow-y-auto h-full flex items-center justify-center">
                    <div className="space-y-4 md:space-y-6 text-center max-w-lg w-full">
                      {/* Heading */}
                      <div>
                        <h2 className="text-white text-2xl font-bold mb-2">Invite people</h2>
                        <p className="text-gray-400 text-sm">
                          Invite people to join you for a recording session.
                        </p>
                      </div>

                      {/* Lottie Animation Placeholder */}
                      <div className="w-32 h-32 md:w-48 md:h-48 mx-auto bg-gradient-to-br from-opus-purple-600/20 to-opus-gold-500/20 rounded-full flex items-center justify-center">
                        <svg className="w-16 h-16 md:w-24 md:h-24 text-opus-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
                        </svg>
                      </div>

                      {/* Share Link Section */}
                      <div className="space-y-3 text-left">
                        <div className="flex items-center gap-2 text-white">
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
                          </svg>
                          <span className="font-semibold text-sm">Share a link</span>
                        </div>
                        <p className="text-gray-400 text-xs">
                          Copy the link below and share with others.
                        </p>

                        <div className="bg-white/5 backdrop-blur-xl rounded-xl p-3 border border-white/10">
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={`${window.location.origin}/studio/${sessionId}?role=${selectedInviteRole}`}
                              readOnly
                              className="flex-1 bg-transparent text-gray-300 text-xs outline-none font-mono"
                            />
                            <select
                              value={selectedInviteRole}
                              onChange={(e) => setSelectedInviteRole(e.target.value as 'guest' | 'producer' | 'host')}
                              className="bg-white/5 text-white text-xs px-3 py-2 rounded-lg border border-white/10 outline-none focus:border-opus-purple-600 transition-colors backdrop-blur-xl hover:bg-white/10 cursor-pointer"
                            >
                              <option value="guest">Guest</option>
                              <option value="producer">Producer</option>
                              <option value="host">Host</option>
                            </select>
                            <button
                              onClick={() => {
                                const link = `${window.location.origin}/studio/${sessionId}?role=${selectedInviteRole}`;
                                navigator.clipboard.writeText(link);
                                console.log('📋 Copied invite link:', link);
                              }}
                              className="px-4 py-2 bg-opus-purple-600 hover:bg-opus-purple-700 text-white text-xs font-semibold rounded-lg transition-all shadow-lg shadow-opus-purple-600/20 whitespace-nowrap"
                            >
                              Copy link
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Divider */}
                      <div className="relative">
                        <div className="absolute inset-0 flex items-center">
                          <div className="w-full border-t border-white/10"></div>
                        </div>
                        <div className="relative flex justify-center">
                          <span className="px-3 bg-white/5 text-gray-500 text-xs">Or</span>
                        </div>
                      </div>

                      {/* Invite via Email Section */}
                      <div className="space-y-3 text-left">
                        <div className="flex items-center gap-2 text-white">
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                          </svg>
                          <span className="font-semibold text-sm">Invite via email</span>
                        </div>
                        <p className="text-gray-400 text-xs">
                          An email with instructions on how to join will be sent to all invitees.
                        </p>

                        <div className="bg-white/5 backdrop-blur-xl rounded-xl p-3 border border-white/10">
                          <div className="flex items-center gap-2">
                            <input
                              type="email"
                              placeholder="example@email.com"
                              className="flex-1 bg-white/5 text-white text-xs px-3 py-2 rounded-lg border border-white/10 outline-none focus:border-opus-purple-600 transition-colors placeholder:text-gray-500"
                            />
                            <select className="bg-white/5 text-white text-xs px-3 py-2 rounded-lg border border-white/10 outline-none focus:border-opus-purple-600 transition-colors backdrop-blur-xl hover:bg-white/10 cursor-pointer">
                              <option value="guest">Guest</option>
                              <option value="producer">Producer</option>
                              <option value="host">Host</option>
                            </select>
                            <button className="px-4 py-2 bg-opus-purple-600 hover:bg-opus-purple-700 text-white text-xs font-semibold rounded-lg transition-all shadow-lg shadow-opus-purple-600/20 whitespace-nowrap">
                              Send invite
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                      </div>
                    );
                  }

                  // Use VideoPlayer component with background effects for regular participants
                  const isLocal = participant.id === 'local' || participant.originalParticipantId === 'local';
                  const isScreenShareTile = participant.isScreenShareTile === true;
                  const displayStream = participant.stream;
                  const hasStream = displayStream != null;

                  // Calculate mirroring decision
                  // Mirror ALL camera videos (local AND remote), but NOT screen shares
                  const shouldMirror = !isScreenShareTile;

                  console.log('🎥 [VideoTile] Rendering participant:', {
                    id: participant.id,
                    name: participant.name,
                    originalParticipantId: participant.originalParticipantId,
                    isLocal,
                    isScreenShareTile,
                    hasStream,
                    shouldMirror,
                    mirrorLogic: `Mirror all cameras (${!isScreenShareTile}), but NOT screen shares`,
                  });

                  return (
                    <div className="group relative w-full h-full bg-gray-900 overflow-hidden rounded-2xl flex items-center justify-center">
                      {/* Video Player with effects */}
                      {hasStream && (isScreenShareTile || participant.isCameraOn) ? (
                        <VideoPlayer
                          stream={displayStream}
                          mirrored={shouldMirror} // Mirror all camera feeds, but NOT screen shares
                          muted={isLocal} // Always mute local streams (camera AND screen share) to prevent audio echo
                          className="w-full h-full object-contain"
                        />
                      ) : (
                        // Camera off - show avatar
                        <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-gray-800 to-gray-900">
                          <div className="text-center">
                            <div className="w-24 h-24 mx-auto mb-3 bg-opus-purple-600/20 rounded-full flex items-center justify-center border-2 border-opus-purple-600/40">
                              <span className="text-white text-3xl font-bold">
                                {participant.name.charAt(0).toUpperCase()}
                              </span>
                            </div>
                            <p className="text-white font-medium">{participant.name}</p>
                            <p className="text-gray-400 text-sm mt-1">
                              {/* ✅ FIX: Only show "No stream" error if camera is ON but no stream
                                  If camera is intentionally OFF, just say "Camera off" */}
                              {isLocal && participant.isCameraOn && !hasStream ?
                                'No stream - check console (F12)' :
                                'Camera off'
                              }
                            </p>
                          </div>
                        </div>
                      )}

                      {/* Connecting Overlay - Discord Pattern: Show loading state instead of "no stream" error */}
                      {participant.connectionState === 'connecting' && (
                        <div className="absolute inset-0 bg-[#0A0A0A]/95 backdrop-blur-sm flex items-center justify-center z-10 rounded-2xl">
                          <div className="text-center">
                            <div className="w-12 h-12 border-3 border-gray-600 border-t-gray-300 rounded-full animate-spin mx-auto mb-3"></div>
                            <div className="text-gray-300 text-base font-medium mb-1">Connecting...</div>
                            <div className="text-gray-500 text-sm">{participant.name}</div>
                          </div>
                        </div>
                      )}

                      {/* Reconnecting Overlay - Full Screen */}
                      {participant.connectionState === 'reconnecting' && (
                        <div className="absolute inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-10 rounded-2xl">
                          <div className="text-center">
                            <div className="w-12 h-12 border-4 border-opus-purple-500 border-t-transparent rounded-full animate-spin mx-auto mb-3"></div>
                            <div className="text-white text-lg font-semibold">Reconnecting...</div>
                          </div>
                        </div>
                      )}

                      {/* Raised Hand Icon - Top Left */}
                      {participant.hasRaisedHand && (
                        <div className="absolute top-3 left-3 px-3 py-1.5 bg-[#FF6600] backdrop-blur-sm rounded-lg flex items-center gap-2 shadow-lg animate-pulse">
                          <Hand className="w-5 h-5 text-white" />
                        </div>
                      )}

                      {/* Pin Button - Top Right - Shows on hover only */}
                      <button
                        onClick={() => togglePin(participant.id)}
                        className={`absolute top-3 right-3 w-10 h-10 rounded-full flex items-center justify-center transition-all shadow-lg opacity-0 group-hover:opacity-100 ${
                          pinnedParticipantId === participant.id
                            ? 'bg-opus-purple-600 hover:bg-opus-purple-700'
                            : 'bg-black/60 hover:bg-black/80 backdrop-blur-sm'
                        }`}
                        title={pinnedParticipantId === participant.id ? 'Unpin' : 'Pin'}
                      >
                        <Pin className="w-5 h-5 text-white" />
                      </button>

                      {/* Name overlay - show on hover only for screen shares */}
                      <div className={`absolute bottom-3 left-3 px-3 py-1.5 bg-black/60 backdrop-blur-sm rounded-lg flex items-center gap-2 transition-opacity ${
                        isScreenShareTile ? 'opacity-0 group-hover:opacity-100' : 'opacity-100'
                      }`}>
                        <span className="text-white text-sm font-medium">{participant.name}</span>
                        {/* Only show mic icon for camera feeds, NOT for screen shares */}
                        {!isScreenShareTile && (
                          participant.isMicOn ? (
                            <Mic className="w-4 h-4 text-green-400" />
                          ) : (
                            <MicOff className="w-4 h-4 text-red-400" />
                          )
                        )}
                      </div>

                      {/* Floating Emoji Reactions */}
                      {(() => {
                        // Get participant ID for reactions
                        // For local user, use 'local', for others use their ID
                        const participantId = participant.id;
                        const reactions = participantReactions.get(participantId) || [];

                        return reactions.length > 0 ? (
                          <FloatingEmojiContainer
                            emojis={reactions}
                            onEmojiComplete={(id) => {
                              console.log(`✅ [Host] onEmojiComplete called for ${participantId}, removing id:`, id);
                              setParticipantReactions((prev) => {
                                const updated = new Map(prev);
                                const existing = updated.get(participantId) || [];
                                const filtered = existing.filter(r => r.id !== id);
                                console.log(`🎯 [Host] Animation complete cleanup:`, {
                                  participantId,
                                  before: existing.length,
                                  after: filtered.length,
                                  remainingEmojis: filtered.map(r => r.emoji)
                                });
                                updated.set(participantId, filtered);
                                return updated;
                              });
                            }}
                          />
                        ) : null;
                      })()}
                    </div>
                  );
                };

                // Render carousel with pinned logic
                return (() => {
                  if (pinnedParticipant) {
                    // Pinned mode: Slide 0 = full screen pinned, Slide 1+ = 3x3 grids
                    const MAX_PER_PAGE = 9;
                    const totalGridPages = Math.ceil(otherParticipants.length / MAX_PER_PAGE);
                    const totalPages = 1 + totalGridPages; // 1 pinned page + grid pages

                    console.log('📌 [Carousel] Pinned mode:', {
                      currentPage: carouselPage,
                      totalPages,
                      pinnedName: pinnedParticipant.name,
                      othersCount: otherParticipants.length,
                      gridPages: totalGridPages
                    });

                    // Calculate what to show
                    let content;
                    if (carouselPage === 0) {
                      // First slide: Pinned participant full screen
                      content = (
                        <div className="w-full h-full">
                          {renderVideoTile(pinnedParticipant, 0)}
                        </div>
                      );
                    } else {
                      // Subsequent slides: 3x3 grid of other participants
                      const gridPageIndex = carouselPage - 1;
                      const startIndex = gridPageIndex * MAX_PER_PAGE;
                      const endIndex = Math.min(startIndex + MAX_PER_PAGE, otherParticipants.length);
                      const visibleParticipants = otherParticipants.slice(startIndex, endIndex);

                      content = (
                        <div className={`grid gap-4 w-full h-full grid-cols-3 grid-rows-3`} style={{ gridAutoRows: '1fr' }}>
                          {visibleParticipants.map((participant, index) => (
                            <div key={participant.id} className="w-full h-full min-h-0">
                              {renderVideoTile(participant, startIndex + index)}
                            </div>
                          ))}
                        </div>
                      );
                    }

                    // Calculate which participants are currently visible
                    const visibleParticipantIds = new Set<string>();
                    if (carouselPage === 0) {
                      // Pinned participant is visible on page 0
                      visibleParticipantIds.add(pinnedParticipant.id);
                    } else {
                      // Other participants visible on current grid page
                      const gridPageIndex = carouselPage - 1;
                      const startIndex = gridPageIndex * MAX_PER_PAGE;
                      const endIndex = Math.min(startIndex + MAX_PER_PAGE, otherParticipants.length);
                      otherParticipants.slice(startIndex, endIndex).forEach(p => visibleParticipantIds.add(p.id));
                    }

                    // Find non-visible remote participants (for audio-only playback)
                    const nonVisibleRemoteParticipants = allParticipants.filter(p =>
                      !visibleParticipantIds.has(p.id) &&
                      p.id !== 'local' &&
                      !p.id.includes('local-') && // Exclude local streams
                      p.stream != null
                    );

                    // Carousel navigation
                    return (
                      <>
                        <div className="relative w-full h-full flex items-center gap-4">
                          {/* Left button */}
                          {totalPages > 1 && (
                            <button
                              onClick={() => setCarouselPage(prev => Math.max(0, prev - 1))}
                              disabled={carouselPage === 0}
                              className="flex-shrink-0 w-12 h-12 rounded-full bg-black/80 backdrop-blur-xl border border-white/20 hover:bg-black/90 disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center text-white transition-all shadow-xl"
                            >
                              <ChevronLeft className="w-6 h-6" />
                            </button>
                          )}

                          {/* Content */}
                          <div className="flex-1 h-full">
                            {content}
                          </div>

                          {/* Right button */}
                          {totalPages > 1 && (
                            <button
                              onClick={() => setCarouselPage(prev => Math.min(totalPages - 1, prev + 1))}
                              disabled={carouselPage === totalPages - 1}
                              className="flex-shrink-0 w-12 h-12 rounded-full bg-black/80 backdrop-blur-xl border border-white/20 hover:bg-black/90 disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center text-white transition-all shadow-xl"
                            >
                              <ChevronRight className="w-6 h-6" />
                            </button>
                          )}
                        </div>

                        {/* Hidden audio players for non-visible remote participants */}
                        {nonVisibleRemoteParticipants.map(participant => (
                          <HiddenAudioPlayer
                            key={`audio-${participant.id}`}
                            stream={participant.stream}
                          />
                        ))}
                      </>
                    );
                  } else {
                    // Normal Grid: All participants
                    return (
                      <VideoGrid
                        participants={allParticipants}
                        renderVideoTile={renderVideoTile}
                      />
                    );
                  }
                })();
              })()}

              {/* Teleprompter Overlay - Shows over the video */}
              {showTeleprompter && (
                <Teleprompter
                  isOpen={showTeleprompter}
                  onClose={handleCloseTeleprompter}
                  scriptContent={scriptContent}
                />
              )}
            </div>
          </div>

          {/* Bottom Control Bar - Modern Icon Design */}
          <div className="h-24 px-8 pb-6 flex items-center justify-center">
            <div className="flex items-center gap-3 bg-[#2a2d45]/80 backdrop-blur-xl px-6 py-3 rounded-full border border-white/10 shadow-2xl">
              {/* Record Button - Host only */}
              {isHost && (
                <button
                  onClick={isRecording ? handleStopRecording : handleStartRecording}
                  disabled={isRecordingTransitioning}
                  className={`px-6 py-3 rounded-full font-semibold text-white text-sm flex items-center gap-2 transition-all ${
                    isRecordingTransitioning
                      ? 'bg-gray-600 cursor-not-allowed opacity-50'
                      : isRecording
                      ? 'bg-red-600 hover:bg-red-700 animate-pulse'
                      : 'bg-red-600 hover:bg-red-700'
                  }`}
                  title={
                    isRecordingTransitioning
                      ? 'Processing...'
                      : isRecording
                      ? 'Stop Recording'
                      : 'Start Recording'
                  }
                >
                  <div className={`w-2 h-2 rounded-full bg-white ${isRecordingTransitioning ? 'animate-spin' : ''}`}></div>
                  {isRecordingTransitioning
                    ? 'Processing...'
                    : isRecording
                    ? 'Recording'
                    : 'Record'}
                </button>
              )}

              {/* Mic Button */}
              <button
                onClick={toggleMic}
                className={`w-12 h-12 rounded-full flex items-center justify-center transition-all ${
                  isMicOn
                    ? 'bg-white/10 hover:bg-white/20 text-white'
                    : 'bg-red-600 hover:bg-red-700 text-white'
                }`}
                title={isMicOn ? 'Mute' : 'Unmute'}
              >
                <Mic className="w-5 h-5" />
              </button>

              {/* Camera Button */}
              <button
                onClick={toggleCamera}
                className={`w-12 h-12 rounded-full flex items-center justify-center transition-all ${
                  isCameraOn
                    ? 'bg-white/10 hover:bg-white/20 text-white'
                    : 'bg-red-600 hover:bg-red-700 text-white'
                }`}
                title={isCameraOn ? 'Turn off camera' : 'Turn on camera'}
              >
                <Video className="w-5 h-5" />
              </button>

              {/* Volume/Audio Settings */}
              <div className="relative speaker-menu-container">
                <button
                  onClick={() => setShowSpeakerMenu(!showSpeakerMenu)}
                  className="w-12 h-12 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-all"
                  title="Audio settings"
                >
                  <Volume2 className="w-5 h-5" />
                </button>

                {/* Speaker Selection Menu */}
                {showSpeakerMenu && (
                  <div className="absolute bottom-16 left-1/2 -translate-x-1/2 bg-gray-900/95 backdrop-blur-xl border border-white/20 rounded-lg shadow-xl w-[200px] overflow-hidden z-50">
                    <div className="max-h-64 overflow-y-auto py-1">
                      {audioOutputDevices.length === 0 ? (
                        <div className="p-4 text-center text-gray-400 text-xs">
                          No audio output devices found
                        </div>
                      ) : (
                        audioOutputDevices.map((device) => (
                          <button
                            key={device.deviceId}
                            onClick={() => handleSelectSpeaker(device.deviceId)}
                            className={`w-full px-3 py-2 text-left hover:bg-white/10 transition-all flex items-center gap-2 ${
                              selectedSpeaker === device.deviceId
                                ? 'bg-opus-purple-600/20 text-opus-purple-400'
                                : 'text-white'
                            }`}
                          >
                            <Volume2 className="w-3 h-3 flex-shrink-0" />
                            <div className="flex-1 min-w-0">
                              <p className="text-xs font-medium truncate">
                                {device.label || `Speaker ${device.deviceId.slice(0, 8)}`}
                              </p>
                            </div>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Reactions/Emoji */}
              <div className="relative">
                <button
                  onClick={() => setShowReactionPicker(!showReactionPicker)}
                  className={`w-12 h-12 rounded-full flex items-center justify-center text-white transition-all ${
                    showReactionPicker ? 'bg-opus-purple-600 hover:bg-opus-purple-700' : 'bg-white/10 hover:bg-white/20'
                  }`}
                  title="Reactions"
                >
                  <Smile className="w-5 h-5" />
                </button>
                <EmojiReactionPicker
                  isOpen={showReactionPicker}
                  onClose={() => setShowReactionPicker(false)}
                  onSelectEmoji={(emoji) => {
                    // Send reaction to server - it will broadcast back to everyone including us
                    sendReaction(emoji);
                    // Don't close the picker, allow multiple reactions
                  }}
                />
              </div>

              {/* Raise Hand */}
              <button
                onClick={toggleRaiseHand}
                className={`w-12 h-12 rounded-full flex items-center justify-center text-white transition-all ${
                  hasRaisedHand
                    ? 'bg-[#FF6600] hover:bg-[#FF6600]/90'
                    : 'bg-white/10 hover:bg-white/20'
                }`}
                title={hasRaisedHand ? 'Lower hand' : 'Raise hand'}
              >
                <Hand className="w-5 h-5" />
              </button>

              {/* Script - with click menu */}
              <div className="relative script-menu-container">
                <button
                  onClick={() => setShowScriptMenu(!showScriptMenu)}
                  className={`w-12 h-12 rounded-full flex items-center justify-center text-white transition-all ${
                    showScriptEditor || showTeleprompter ? 'bg-opus-purple-600 hover:bg-opus-purple-700' : 'bg-white/10 hover:bg-white/20'
                  }`}
                  title="Script"
                >
                  <FileText className="w-5 h-5" />
                </button>

                {/* Script Menu - Shows on click */}
                {showScriptMenu && (
                  <div className="absolute bottom-16 left-1/2 -translate-x-1/2 bg-gray-900/95 backdrop-blur-xl border border-white/20 rounded-lg shadow-xl w-[220px] overflow-hidden z-50">
                    <div className="py-1">
                      {/* Script option */}
                      <button
                        onClick={() => {
                          // Close teleprompter if open (mutual exclusivity)
                          if (showTeleprompter) {
                            setShowTeleprompter(false);
                          }
                          setShowScriptEditor(!showScriptEditor);
                          setShowScriptMenu(false);
                        }}
                        className={`w-full px-4 py-3 text-left transition-all flex items-center gap-3 ${
                          showScriptEditor
                            ? 'bg-opus-purple-600/20 text-white hover:bg-opus-purple-600/30'
                            : 'text-white hover:bg-white/10'
                        }`}
                      >
                        <FileText className="w-5 h-5 flex-shrink-0" />
                        <span className="text-sm font-medium">Script</span>
                        {showScriptEditor && (
                          <div className="ml-auto w-2 h-2 rounded-full bg-opus-purple-500" />
                        )}
                      </button>

                      {/* Teleprompter option */}
                      <button
                        onClick={() => {
                          handleOpenTeleprompter();
                          setShowScriptMenu(false);
                        }}
                        className={`w-full px-4 py-3 text-left transition-all flex items-center gap-3 ${
                          showTeleprompter
                            ? 'bg-opus-purple-600/20 text-white hover:bg-opus-purple-600/30'
                            : 'text-white hover:bg-white/10'
                        }`}
                      >
                        <div className="relative flex items-center gap-3 flex-1">
                          <Play className="w-5 h-5 flex-shrink-0" />
                          <span className="text-sm font-medium">Present with Teleprompter</span>
                          <div className="ml-auto flex items-center gap-2">
                            {showTeleprompter && (
                              <div className="w-2 h-2 rounded-full bg-opus-purple-500" />
                            )}
                            <div className="w-6 h-6 rounded-full bg-green-600/20 flex items-center justify-center">
                              <Zap className="w-3 h-3 text-green-400" />
                            </div>
                          </div>
                        </div>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Share Menu - Screen, Presentation, Other Sources */}
              <div className="relative share-menu-container">
                <button
                  onClick={() => setShowShareMenu(!showShareMenu)}
                  className={`w-12 h-12 rounded-full flex items-center justify-center text-white transition-all ${
                    isScreenSharing
                      ? 'bg-opus-purple-600 hover:bg-opus-purple-700'
                      : 'bg-white/10 hover:bg-white/20'
                  }`}
                  title="Share content"
                >
                  {isScreenSharing ? (
                    <MonitorOff className="w-5 h-5" />
                  ) : (
                    <Monitor className="w-5 h-5" />
                  )}
                </button>

                {/* Share Menu Dropdown */}
                {showShareMenu && (
                  <div className="absolute bottom-16 left-1/2 -translate-x-1/2 bg-gray-900/95 backdrop-blur-xl border border-white/20 rounded-lg shadow-xl w-[220px] overflow-hidden z-50">
                    <div className="py-1">
                      {/* Screen Share option */}
                      <button
                        onClick={() => {
                          if (isScreenSharing) {
                            stopScreenShare();
                          } else {
                            startScreenShare();
                          }
                          setShowShareMenu(false);
                        }}
                        className="w-full px-4 py-3 text-left hover:bg-white/10 transition-all flex items-center gap-3 text-white"
                      >
                        {isScreenSharing ? (
                          <>
                            <MonitorOff className="w-5 h-5 flex-shrink-0 text-opus-purple-400" />
                            <span className="text-sm font-medium">Stop Screen Share</span>
                          </>
                        ) : (
                          <>
                            <Monitor className="w-5 h-5 flex-shrink-0" />
                            <span className="text-sm font-medium">Screen Share</span>
                          </>
                        )}
                      </button>

                      {/* Presentation option - Coming soon */}
                      <button
                        onClick={() => {
                          showToast('info', 'Presentation mode coming soon', 2000);
                          setShowShareMenu(false);
                        }}
                        className="w-full px-4 py-3 text-left hover:bg-white/10 transition-all flex items-center gap-3 text-gray-400"
                      >
                        <svg className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 21a4 4 0 01-4-4V5a2 2 0 012-2h4a2 2 0 012 2v12a4 4 0 01-4 4zm0 0h12a2 2 0 002-2v-4a2 2 0 00-2-2h-2.343M11 7.343l1.657-1.657a2 2 0 012.828 0l2.829 2.829a2 2 0 010 2.828l-8.486 8.485M7 17h.01" />
                        </svg>
                        <div className="flex-1">
                          <span className="text-sm font-medium">Presentation</span>
                          <span className="text-xs text-gray-500 block">Coming soon</span>
                        </div>
                      </button>

                      {/* Additional Sources - Coming soon */}
                      <button
                        onClick={() => {
                          showToast('info', 'Additional sources coming soon', 2000);
                          setShowShareMenu(false);
                        }}
                        className="w-full px-4 py-3 text-left hover:bg-white/10 transition-all flex items-center gap-3 text-gray-400"
                      >
                        <svg className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                        </svg>
                        <div className="flex-1">
                          <span className="text-sm font-medium">Other Sources</span>
                          <span className="text-xs text-gray-500 block">HDMI, Camera, etc.</span>
                        </div>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Connection Quality Indicator */}
              <div className="px-3 border-l border-white/10">
                <ConnectionIndicator
                  quality={connectionQuality as any}
                  state={connectionState as any}
                  rtt={connectionMetrics?.rtt || 0}
                  packetLoss={connectionMetrics?.packetLoss || 0}
                  bitrate={connectionMetrics?.bitrate || 0}
                  showDetails={false}
                  showLabel={false}
                  size="md"
                />
              </div>

              {/* Leave/End Session Dropdown (Host only) */}
              {isHost && (
                <div className="relative" ref={endDropdownRef}>
                  <button
                    onClick={() => setShowEndDropdown(!showEndDropdown)}
                    className="flex items-center gap-1 px-3 h-12 rounded-full bg-red-600 hover:bg-red-700 text-white transition-all"
                    title="End session options"
                  >
                    <PhoneOff className="w-5 h-5" />
                    <ChevronDown className="w-4 h-4" />
                  </button>

                  {/* Dropdown Menu */}
                  {showEndDropdown && (
                    <div className="absolute bottom-full right-0 mb-2 w-48 bg-[#1a1d2e]/95 backdrop-blur-xl border border-white/10 rounded-xl shadow-2xl overflow-hidden animate-slide-up z-50">
                      {/* Leave Option */}
                      <button
                        onClick={async () => {
                          setShowEndDropdown(false);
                          if (confirm('Leave the session? Others can continue without you.')) {
                            leaveSession();
                            router.push('/dashboard');
                          }
                        }}
                        className="w-full px-4 py-3 text-left text-white hover:bg-white/10 transition-all flex items-center gap-3 border-b border-white/10"
                      >
                        <ArrowLeft className="w-4 h-4" />
                        <div>
                          <div className="font-medium text-sm">Leave</div>
                          <div className="text-xs text-gray-400">Session continues</div>
                        </div>
                      </button>

                      {/* End for All Option */}
                      <button
                        onClick={async () => {
                          setShowEndDropdown(false);
                          if (confirm('End session for everyone? This cannot be undone.')) {
                            try {
                              console.log('🔚 [Host] Ending session for all');
                              // End recording session
                              await endSession();
                              // Notify all participants via socket
                              socket?.emit('end-session', sessionId);
                              // Leave studio
                              leaveSession();
                              router.push('/dashboard');
                              showToast('Session ended for all participants', 'success');
                            } catch (err) {
                              console.error('Failed to end session:', err);
                              showToast('Failed to end session', 'error');
                            }
                          }
                        }}
                        className="w-full px-4 py-3 text-left text-red-400 hover:bg-red-500/10 transition-all flex items-center gap-3"
                      >
                        <PhoneOff className="w-4 h-4" />
                        <div>
                          <div className="font-medium text-sm">End for All</div>
                          <div className="text-xs text-red-400/70">Ends for everyone</div>
                        </div>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Leave Button (Guest only) */}
              {!isHost && (
                <button
                  onClick={() => {
                    if (confirm('Leave the session?')) {
                      leaveSession();
                      router.push('/dashboard');
                    }
                  }}
                  className="flex items-center gap-2 px-4 h-12 rounded-full bg-red-600 hover:bg-red-700 text-white transition-all"
                  title="Leave session"
                >
                  <PhoneOff className="w-5 h-5" />
                  <span className="font-medium text-sm">Leave</span>
                </button>
              )}
            </div>
          </div>
        </div>
        </div>
      </div>

        {/* Backdrop for sidebar */}
        {showRightSidebar && (
          <div
            className="fixed inset-0 bg-black/30 backdrop-blur-sm z-40 animate-fade-in"
            onClick={() => setShowRightSidebar(false)}
          />
        )}

        {/* 3. Sidebar - Fixed Overlay Panel (slides in from right) */}
        {showRightSidebar && (
        <div className="fixed right-0 top-0 h-screen w-[380px] bg-[#1a1d2e]/95 backdrop-blur-xl border-l border-white/10 overflow-y-auto z-50 shadow-2xl animate-slide-in-right">
          {/* Sidebar header */}
          <div className="p-4 border-b border-white/10 sticky top-0 bg-[#1a1d2e]/60 backdrop-blur-xl z-10">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-white font-semibold flex items-center gap-2">
                <Users className="w-5 h-5" />
                Participants
                <span className="text-xs text-gray-400">({participants.size + 1})</span>
              </h3>
              <div className="flex items-center gap-2">
                {/* Host-only: Invite button */}
                {isHost && (
                  <button
                    onClick={() => setShowInvitePeople(true)}
                    className="px-3 py-1.5 bg-opus-purple-600 hover:bg-opus-purple-700 text-white text-xs font-semibold rounded-lg transition-all"
                  >
                    Invite
                  </button>
                )}
                <button
                  onClick={() => setShowRightSidebar(false)}
                  className="text-gray-400 hover:text-white transition-colors"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            </div>

            {/* Tab navigation */}
            <div className="flex gap-2">
              <button
                onClick={() => setSidebarTab('people')}
                className={`flex-1 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                  sidebarTab === 'people'
                    ? 'bg-white/10 text-white'
                    : 'text-gray-400 hover:text-white hover:bg-white/5'
                }`}
              >
                <Users className="w-4 h-4 inline mr-2" />
                People
              </button>
            </div>
          </div>

          {/* Sidebar content */}
          <div className="p-4 space-y-3">
              {/* Join Requests Section - Host only */}
              {isHost && joinRequests.length > 0 && (
                <div className="space-y-2">
                  <p className="text-gray-400 text-xs font-semibold uppercase tracking-wider mb-2">
                    Join Requests ({joinRequests.length})
                  </p>
                  {joinRequests.map((request) => (
                    <div key={request.socketId} className="p-3 rounded-lg bg-opus-purple-600/10 border border-opus-purple-600/30">
                      <div className="flex items-start gap-3 mb-3">
                        <div className="w-10 h-10 rounded-full bg-opus-gold-500 flex items-center justify-center flex-shrink-0">
                          <span className="text-white font-bold text-sm">
                            {request.userName?.charAt(0).toUpperCase() || 'G'}
                          </span>
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-white font-medium text-sm">{request.userName}</p>
                          <p className="text-gray-400 text-xs capitalize">Requesting to join</p>
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={() => handleRejectJoinRequest(request.socketId)}
                          className="flex-1 px-3 py-1.5 bg-white/10 hover:bg-white/20 text-white rounded-lg transition-all text-xs font-medium flex items-center justify-center gap-1"
                        >
                          <X className="w-3 h-3" />
                          Reject
                        </button>
                        <button
                          onClick={() => handleApproveJoinRequest(request.socketId)}
                          className="flex-1 px-3 py-1.5 bg-white hover:bg-white/90 text-opus-purple-700 rounded-lg transition-all text-xs font-semibold flex items-center justify-center gap-1"
                        >
                          <Plus className="w-3 h-3" />
                          Accept
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Host (You) */}
              <div>
                {joinRequests.length > 0 && (
                  <p className="text-gray-400 text-xs font-semibold uppercase tracking-wider mb-2 mt-4">
                    In Session ({participants.size + 1})
                  </p>
                )}
                <div className="p-3 rounded-lg bg-white/5 border border-white/10">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-full bg-opus-purple-600 flex items-center justify-center">
                      <span className="text-white font-bold text-sm">
                        {user?.name?.charAt(0).toUpperCase() || 'H'}
                      </span>
                    </div>
                    <div className="flex-1">
                      <div className="flex items-center gap-2">
                        <p className="text-white font-medium text-sm">{user?.name || 'Host'} (You)</p>
                        <span className="px-2 py-0.5 bg-opus-purple-600/20 border border-opus-purple-600/40 rounded text-opus-purple-400 text-[10px] font-semibold uppercase">
                          {role}
                        </span>
                      </div>
                      <p className="text-gray-400 text-xs">{user?.email}</p>
                    </div>
                    <div className="flex items-center gap-1">
                      {isMicOn ? (
                        <Mic className="w-4 h-4 text-green-400" />
                      ) : (
                        <MicOff className="w-4 h-4 text-red-400" />
                      )}
                      {isCameraOn ? (
                        <Video className="w-4 h-4 text-green-400" />
                      ) : (
                        <VideoOff className="w-4 h-4 text-red-400" />
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Participants */}
              {Array.from(participants.values()).map((participant: any, idx: number) => (
                <div key={idx} className="p-3 rounded-lg bg-white/5 border border-white/10">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-full bg-gray-600 flex items-center justify-center">
                      <span className="text-white font-bold text-sm">
                        {participant.userName?.charAt(0).toUpperCase() || 'G'}
                      </span>
                    </div>
                    <div className="flex-1">
                      <div className="flex items-center gap-2">
                        <p className="text-white font-medium text-sm">{participant.userName || 'Guest'}</p>
                        {participant.role === 'host' && (
                          <span className="px-2 py-0.5 bg-opus-purple-600/20 border border-opus-purple-600/40 rounded text-opus-purple-400 text-[10px] font-semibold">
                            HOST
                          </span>
                        )}
                      </div>
                      <p className="text-gray-400 text-xs capitalize">{participant.role || 'Guest'}</p>
                    </div>
                    <div className="flex items-center gap-1">
                      {participant.isMicOn ? (
                        <Mic className="w-4 h-4 text-green-400" />
                      ) : (
                        <MicOff className="w-4 h-4 text-red-400" />
                      )}
                      {participant.isCameraOn ? (
                        <Video className="w-4 h-4 text-green-400" />
                      ) : (
                        <VideoOff className="w-4 h-4 text-red-400" />
                      )}
                    </div>
                  </div>
                </div>
              ))}

              {/* Empty state */}
              {participants.size === 0 && (
                <div className="text-center py-8 px-4">
                  <div className="w-16 h-16 mx-auto mb-3 bg-white/5 rounded-full flex items-center justify-center">
                    <Users className="w-8 h-8 text-gray-500" />
                  </div>
                  <p className="text-gray-400 text-sm mb-3">
                    {isHost ? 'No participants yet' : 'Waiting for others to join...'}
                  </p>
                  {isHost && (
                    <button
                      onClick={() => setShowInvitePeople(true)}
                      className="px-4 py-2 bg-opus-purple-600 hover:bg-opus-purple-700 text-white text-sm font-semibold rounded-lg transition-all"
                    >
                      Invite people
                    </button>
                  )}
                </div>
              )}
            </div>
        </div>
        )}

      {/* Modals */}
      {showInvitePeople && (
        <InvitePeopleModal
          isOpen={showInvitePeople}
          onClose={() => setShowInvitePeople(false)}
          sessionId={sessionId}
        />
      )}

      {showStudioSettings && (
        <CleanStudioSettingsPanel
          isOpen={showStudioSettings}
          onClose={() => setShowStudioSettings(false)}
          onOpenAllSettings={() => {
            setShowStudioSettings(false);
            setShowAllSettings(true);
          }}
        />
      )}

      {showAllSettings && (
        <AllSettingsModal
          isOpen={showAllSettings}
          onClose={() => setShowAllSettings(false)}
        />
      )}

      {showLiveStreamPanel && (
        <LiveStreamPanel
          isOpen={showLiveStreamPanel}
          onClose={() => setShowLiveStreamPanel(false)}
          userName={user?.name}
        />
      )}

      {/* Element Sidebars */}
      <BrandSidebar
        isOpen={showBrandSidebar}
        onClose={() => setShowBrandSidebar(false)}
        onAddElement={(type, data) => {
          console.log('Adding brand element:', type, data);
          // TODO: Integrate with canvas/layout system
          setShowBrandSidebar(false);
        }}
      />

      <TextSidebar
        isOpen={showTextSidebar}
        onClose={() => setShowTextSidebar(false)}
        onAddElement={(type, data) => {
          console.log('Adding text element:', type, data);
          // TODO: Integrate with canvas/layout system
          setShowTextSidebar(false);
        }}
      />

      <MediaSidebar
        isOpen={showMediaSidebar}
        onClose={() => setShowMediaSidebar(false)}
        isHost={isHost}
      />

      {/* Chat Sidebar */}
      <ChatSidebar
        isOpen={showChatSidebar}
        onClose={() => setShowChatSidebar(false)}
        sessionId={sessionId}
        currentUserId={user?.id || user?._id || ''}
        currentUserName={user?.name || 'User'}
        socket={socket}
      />

      {/* End Session Confirmation Modal */}
      <EndSessionModal
        isOpen={showEndSessionModal}
        onClose={() => setShowEndSessionModal(false)}
        onConfirm={handleEndSession}
        participantCount={participants.size}
      />

      {/* Discord-Style Reconnecting Overlay */}
      <ReconnectingOverlay
        isVisible={isReconnecting}
        attempt={reconnectAttempt}
        maxAttempts={maxRetries}
        reason="Connection lost. Attempting to reconnect..."
      />

      {/* Recording Indicator */}
      <RecordingIndicator />

      {/* Recording Settings Modal */}
      {showRecordingSettings && (
        <RecordingSettingsModal
          isOpen={showRecordingSettings}
          onClose={() => setShowRecordingSettings(false)}
          currentSettings={recordingSettings}
          onSave={updateRecordingSettings}
        />
      )}

      {/* Recording Upload Sidebar - Shows upload progress during and after recording */}
      {(isRecording || currentRecording) && currentRecording && (
        <RecordingUploadSidebar
          recordingId={currentRecording.id}
          participants={participants}
          isRecording={isRecording}
        />
      )}

      {/* Recording Analytics Modal - Shows quality report after recording completes */}
      {showRecordingAnalytics && completedRecordingData && (
        <RecordingAnalyticsModal
          isOpen={showRecordingAnalytics}
          onClose={() => setShowRecordingAnalytics(false)}
          recordingId={completedRecordingData.recordingId}
          participants={participants}
          recordingStartTime={completedRecordingData.startTime}
          recordingEndTime={completedRecordingData.endTime}
        />
      )}

      {/* Error Recovery Modal - Shows enhanced error messages with recovery suggestions */}
      {showErrorRecovery && currentError && (
        <ErrorRecoveryModal
          isOpen={showErrorRecovery}
          onClose={() => {
            setShowErrorRecovery(false);
            setCurrentError(null);
            setErrorRetryAction(null);
          }}
          error={currentError}
          onRetry={errorRetryAction || undefined}
        />
      )}
    </div>
  );
}
