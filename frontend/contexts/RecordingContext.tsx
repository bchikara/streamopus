'use client';

import React, { createContext, useContext, useState, useCallback, useRef, useEffect } from 'react';
import { useMutation, useLazyQuery } from '@apollo/client/react';
import { UploadQueueManager, UploadStats, ChunkDetail } from '@/lib/upload/UploadQueueManager';
import { LocalRecorder, RecorderOptions } from '@/lib/recording/LocalRecorder';
import { indexedDBManager } from '@/lib/storage/IndexedDBManager';
import { CREATE_STUDIO_RECORDING, FINALIZE_RECORDING } from '@/lib/graphql/recordings';
import { GET_PROJECT_BY_SESSION, GET_PROJECT, GET_PROJECTS, CREATE_PROJECT } from '@/lib/graphql/projects';
import { useToast } from '@/contexts/ToastContext';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { useSocket } from '@/contexts/SocketContext';
import { RecordingStateMachine, RecordingState as SMState, RecordingEvent, createRecordingStateMachine } from '@/lib/recording/RecordingStateMachine';
import { RecordingStateReset } from '@/lib/recording/RecordingStateReset';
import { crashRecoveryManager, RecoveryState } from '@/lib/recording/CrashRecoveryManager';

// Recording quality settings
export interface RecordingQualitySettings {
  videoQuality: '480p' | '720p' | '1080p' | '4k';
  streamingQuality: '480p' | '720p' | '1080p';
  audioQuality: 'voice' | 'high' | 'maximum' | 'lossless';
  noiseReduction: boolean;
  autoVolume: boolean;
}

// Recording state
export type RecordingState = 'idle' | 'recording' | 'paused' | 'stopped';

// Upload timing preference
export type UploadTiming = 'during';

// Recording mode
export type RecordingMode = 'audio-video' | 'audio-only';

// Chunk metadata
export interface RecordingChunk {
  id: string;
  blob: Blob;
  timestamp: number;
  duration: number;
  participantId: string;
  streamType: 'camera' | 'screen' | 'audio';
  uploaded: boolean;
  chunkIndex: number; // Sequential index for ordering
  sourceStartOffset?: number; // When this source started relative to recording start (ms)
  // Session-based timing (for distributed recording sync)
  sessionStartTime?: number; // When the session started (absolute timestamp in ms)
  chunkStartTime?: number; // When this chunk started (absolute timestamp in ms)
  participantJoinTime?: number; // When this participant joined the session (absolute timestamp in ms)
  sessionOffset?: number; // Milliseconds from session start to chunk start
  participantOffset?: number; // Milliseconds from participant join to chunk start
}

// Recording (a single recording within a session)
export interface Recording {
  id: string;
  sessionId: string;
  title: string;
  startTime: number;
  endTime?: number;
  pausedTime: number; // Total time spent paused (for accurate duration)
  chunkIds: string[]; // References to chunks
  totalSize: number;
  status: 'recording' | 'paused' | 'stopped' | 'uploading' | 'uploaded' | 'failed';
  uploadProgress: number; // 0-100
  projectId?: string | null; // Associated project (null if auto-create failed)
  isDistributed?: boolean; // ✅ FIX #13: Explicit flag for distributed recording (not string matching)
}

// Recording session (can have multiple recordings)
export interface RecordingSession {
  id: string;
  title: string;
  startTime: number;
  participantJoinTime: number; // When this participant joined the session
  endTime?: number;
  recordings: Recording[]; // Multiple recordings per session
  currentRecordingId?: string; // ID of currently active recording
  totalSize: number;
  participants: string[];
  projectId?: string | null; // Associated project (null if auto-create failed)
}

// Streams to record
export interface RecordingStreams {
  camera?: MediaStream;
  screen?: MediaStream;
  audio?: MediaStream;
}

interface RecordingContextType {
  // State
  recordingState: RecordingState;
  isRecording: boolean;
  currentSession: RecordingSession | null;
  currentRecording: Recording | null; // Currently active recording
  lastCompletedRecording: Recording | null; // Last recording that was stopped (for UI display)
  qualitySettings: RecordingQualitySettings;
  uploadTiming: UploadTiming;
  uploadStats: UploadStats;
  recordingTitle: string;
  recordingMode: RecordingMode;

  // Session controls
  startSession: (sessionId: string, projectId?: string) => void;
  endSession: () => Promise<void>; // Triggers upload if timing is "after session"

  // Recording controls (within a session)
  startRecording: (streams: RecordingStreams, sharedRecordingId?: string, sharedQualitySettings?: Partial<RecordingQualitySettings>) => Promise<Recording>;
  stopRecording: (shouldFinalize?: boolean) => Promise<void>; // ✅ FIX #13: shouldFinalize param - only host finalizes distributed recordings
  pauseRecording: () => void;
  resumeRecording: () => void;
  addSourceToRecording: (sourceType: 'screen' | 'camera' | 'audio', stream: MediaStream) => Promise<void>; // ✅ NEW: Add source mid-recording
  replaceRecorderStream: (streamType: 'camera' | 'screen' | 'audio', newStream: MediaStream) => void; // ✅ FIX #3: Replace stream after WebRTC reconnection
  uploadAndFinalizeRecording: (recordingId: string) => Promise<void>; // For 'after' upload mode

  // Settings
  updateQualitySettings: (settings: Partial<RecordingQualitySettings>) => void;
  setUploadTiming: (timing: UploadTiming) => void;
  setRecordingTitle: (title: string) => void;
  setRecordingMode: (mode: RecordingMode) => void;

  // Recordings management
  getAllRecordings: () => Recording[]; // Get all recordings in current session
  getRecordingById: (id: string) => Recording | null;

  // Upload controls
  pauseUploads: () => void;
  resumeUploads: () => void;
  retryFailedUploads: () => Promise<void>;
  clearCompletedUploads: () => Promise<void>;
  getAllUploadRecordings: () => Promise<Recording[]>; // Changed from chunks

  // Stats
  getRecordingDuration: () => number;
  getTotalSize: () => number;
}

const RecordingContext = createContext<RecordingContextType | undefined>(undefined);

export function RecordingProvider({ children }: { children: React.ReactNode}) {
  // Toast for notifications
  const { showToast } = useToast();

  // ✅ Get authenticated user for participantId
  const { user } = useUserProfile();

  // Socket for distributed recording coordination
  const { socket } = useSocket();

  // State
  const [recordingState, setRecordingState] = useState<RecordingState>('idle');
  const [currentSession, setCurrentSession] = useState<RecordingSession | null>(null);
  const [currentRecording, setCurrentRecording] = useState<Recording | null>(null); // NEW: Currently active recording
  const [lastCompletedRecording, setLastCompletedRecording] = useState<Recording | null>(null); // Track last recording for UI
  const [qualitySettings, setQualitySettings] = useState<RecordingQualitySettings>({
    videoQuality: '1080p',
    streamingQuality: '720p',
    audioQuality: 'high',
    noiseReduction: true,
    autoVolume: true,
  });
  // ✅ DEFAULT: 'during' is the industry standard (Riverside.fm, Descript, etc.)
  // Users can change to 'after' for solo recordings, but distributed recordings ALWAYS use 'during'
  const [uploadTiming, setUploadTiming] = useState<UploadTiming>('during');
  const [uploadStats, setUploadStats] = useState<UploadStats>({
    queued: 0,
    uploading: 0,
    completed: 0,
    failed: 0,
    uploadSpeed: 0,
    totalSize: 0,
    uploadedSize: 0,
  });
  const [recordingTitle, setRecordingTitle] = useState('Recording');
  const [recordingMode, setRecordingMode] = useState<RecordingMode>('audio-video');

  // ✅ FIX #6: localStorage keys for persistence
  const RECORDING_STATE_KEY = 'opus_recording_state';
  const USED_NAMES_KEY = 'opus_used_recording_names';
  const NAMES_SESSION_KEY = 'opus_names_session_id'; // Track which session the names belong to

  // ✅ FIX: Load used recording names from localStorage on mount (survives page refresh)
  useEffect(() => {
    const savedNames = localStorage.getItem(USED_NAMES_KEY);
    const savedSessionId = localStorage.getItem(NAMES_SESSION_KEY);
    const activeSessionId = localStorage.getItem('activeSessionId');

    if (savedNames && savedSessionId && activeSessionId === savedSessionId) {
      // Only load names if they're for the current session
      try {
        const names = JSON.parse(savedNames);
        usedRecordingNamesRef.current = new Set(names);
        console.log('[RecordingContext] 📝 Loaded used recording names from localStorage:', names);
      } catch (error) {
        console.error('[RecordingContext] Failed to parse used names:', error);
        localStorage.removeItem(USED_NAMES_KEY);
        localStorage.removeItem(NAMES_SESSION_KEY);
      }
    } else if (savedNames) {
      // Names are for a different session - clear them
      console.log('[RecordingContext] 🗑️  Clearing used names from different session');
      localStorage.removeItem(USED_NAMES_KEY);
      localStorage.removeItem(NAMES_SESSION_KEY);
    }
  }, []);

  // ✅ FIX #6: Persist recording state to localStorage
  useEffect(() => {
    if (currentRecording && recordingState !== 'idle') {
      const stateToSave = {
        recordingId: currentRecording.id,
        sessionId: currentRecording.sessionId,
        recordingState,
        startTime: currentRecording.startTime,
        title: currentRecording.title,
        timestamp: Date.now(),
      };

      localStorage.setItem(RECORDING_STATE_KEY, JSON.stringify(stateToSave));
      console.log('[RecordingContext] 💾 Saved recording state to localStorage:', stateToSave);
    } else {
      // Recording stopped or idle - clear localStorage
      localStorage.removeItem(RECORDING_STATE_KEY);
      console.log('[RecordingContext] 🗑️  Cleared recording state from localStorage');
    }
  }, [currentRecording, recordingState]);

  // ✅ FIX #6: Recover recording state on mount (page refresh)
  useEffect(() => {
    const savedStateStr = localStorage.getItem(RECORDING_STATE_KEY);
    if (savedStateStr) {
      try {
        const savedState = JSON.parse(savedStateStr);

        // Check if saved state is recent (< 5 minutes old)
        const age = Date.now() - savedState.timestamp;
        const maxAge = 5 * 60 * 1000; // 5 minutes

        if (age < maxAge) {
          console.log('[RecordingContext] 🔄 Recovered recording state from localStorage:', savedState);
          console.log('[RecordingContext] ⚠️  Recording was in progress before page refresh');
          console.log('[RecordingContext] 💡 Note: You should check with server if recording is still active');

          // Show warning to user
          showToast('warning', 'Recording was in progress before page refresh. Please check recording status.');

          // Note: We don't automatically resume recording here because:
          // 1. MediaStream objects are lost on refresh (can't resume without new streams)
          // 2. We need to verify with server if recording is still active
          // 3. User needs to manually restart their camera/mic
          // Instead, we just warn the user and clear the state
          localStorage.removeItem(RECORDING_STATE_KEY);
        } else {
          console.log('[RecordingContext] ⏰ Saved recording state too old, ignoring:', {
            age: Math.round(age / 1000) + 's',
            maxAge: Math.round(maxAge / 1000) + 's'
          });
          localStorage.removeItem(RECORDING_STATE_KEY);
        }
      } catch (error) {
        console.error('[RecordingContext] ❌ Failed to parse saved recording state:', error);
        localStorage.removeItem(RECORDING_STATE_KEY);
      }
    }
  }, []); // Run once on mount

  // GraphQL mutation and queries
  // Note: We use refetchQueries to automatically update project page after recording creation
  const [createStudioRecording] = useMutation<any, any>(CREATE_STUDIO_RECORDING, {
    refetchQueries: (result) => {
      const projectId = result?.data?.createStudioRecording?.recording?.projectId;
      if (projectId) {
        console.log('[RecordingContext] 🔄 Refetching queries for projectId:', projectId);
        return [
          { query: GET_PROJECT, variables: { id: projectId } },
          { query: GET_PROJECTS }
        ];
      }
      console.log('[RecordingContext] ⚠️  No projectId in result, refetching all projects');
      return [{ query: GET_PROJECTS }];
    },
    awaitRefetchQueries: true,
    onCompleted: (data) => {
      if (data?.createStudioRecording?.success) {
        showToast('success', 'Recording saved successfully');
      }
    },
    onError: (error) => {
      console.error('[RecordingContext] ❌ Failed to save recording:', error);
      showToast('error', `Failed to save recording: ${error.message}`);
    },
  });

  // ✅ NEW: Finalize recording mutation (queue-based pipeline)
  const [finalizeRecording] = useMutation<any, any>(FINALIZE_RECORDING, {
    onCompleted: (data) => {
      if (data?.finalizeRecording?.success) {
        console.log('[RecordingContext] ✅ Recording finalization queued:', data.finalizeRecording.tempRecordingId);
        showToast('success', 'Recording is being processed. You\'ll be notified when it\'s ready.');
      }
    },
    onError: (error) => {
      console.error('[RecordingContext] ❌ Failed to finalize recording:', error);
      showToast('error', `Failed to finalize recording: ${error.message}`);
    },
  });

  const [getProjectBySession] = useLazyQuery<any, any>(GET_PROJECT_BY_SESSION);
  const [createProject] = useMutation<any, any>(CREATE_PROJECT);

  // Refs
  const recordersRef = useRef<Map<string, LocalRecorder>>(new Map()); // Track active recorders
  const uploadQueueRef = useRef<UploadQueueManager>(new UploadQueueManager());
  const usedRecordingNamesRef = useRef<Set<string>>(new Set()); // Track used names for suffix logic
  const pauseStartTimeRef = useRef<number | null>(null); // Track when pause started
  const recordingStartTimeRef = useRef<number>(0); // Track actual recording start (for duration)

  // CRITICAL: Refs for current recording/session to avoid state closure issues in callbacks
  const currentRecordingRef = useRef<Recording | null>(null);
  const currentSessionRef = useRef<RecordingSession | null>(null);

  // ✅ FIX #8: Track effective upload timing for current recording (can be overridden for distributed recording)
  const effectiveUploadTimingRef = useRef<UploadTiming>('during');

  // ✅ FIX #13: Ref to stopRecording function to avoid circular dependency in socket listener
  const stopRecordingRef = useRef<((shouldFinalize?: boolean) => Promise<void>) | null>(null);

  // ✅ PHASE 2: State machine for atomic transitions and race condition prevention
  const stateMachineRef = useRef<RecordingStateMachine | null>(null);

  // ✅ FIX #4.4: Quota monitoring cleanup ref
  const quotaMonitoringCleanupRef = useRef<(() => void) | null>(null);

  // Derived state
  const isRecording = recordingState === 'recording';

  // Sync refs with state (critical for handleChunk to work correctly)
  useEffect(() => {
    currentRecordingRef.current = currentRecording;
  }, [currentRecording]);

  useEffect(() => {
    currentSessionRef.current = currentSession;
  }, [currentSession]);

  // ✅ PHASE 2: Initialize state machine and crash recovery on mount
  useEffect(() => {
    // Initialize state machine
    stateMachineRef.current = createRecordingStateMachine((from, to, event) => {
      console.log('[RecordingContext] 🎬 State transition:', { from, to, event });

      // Sync UI state with state machine
      if (to === SMState.RECORDING) {
        setRecordingState('recording');
      } else if (to === SMState.PAUSED) {
        setRecordingState('paused');
      } else if (to === SMState.STOPPED) {
        setRecordingState('stopped');
      } else if (to === SMState.IDLE || to === SMState.READY) {
        setRecordingState('idle');
      }
    });

    // Check for crash recovery
    const recoveryState = crashRecoveryManager.checkForRecovery();
    if (recoveryState) {
      console.log('[RecordingContext] 🔄 Recovery detected:', recoveryState);
      showToast('warning', `Found unfinished recording: "${recoveryState.title}". Would you like to resume?`);
      // TODO: Show recovery UI prompt to user
    }

    return () => {
      // Cleanup state machine on unmount
      if (stateMachineRef.current) {
        console.log('[RecordingContext] Cleaning up state machine...');
        // Reset to IDLE before destroying to prevent stuck states
        stateMachineRef.current.destroy();
      }
    };
  }, [showToast]);

  // Initialize upload queue and IndexedDB on mount
  useEffect(() => {
    const initStorage = async () => {
      try {
        // Check if database needs upgrade
        const checkVersion = await new Promise<number>((resolve) => {
          const request = indexedDB.open('OpusRecordingDB');
          request.onsuccess = () => {
            const db = request.result;
            const version = db.version;
            db.close();
            resolve(version);
          };
          request.onerror = () => resolve(0);
        });

        // If old version detected, delete and recreate
        if (checkVersion === 1) {
          console.warn('⚠️ [RecordingContext] Old database detected (v1). Upgrading to v2...');
          await indexedDBManager.deleteOldDatabase();
        }

        // Initialize IndexedDB
        await indexedDBManager.init();
        console.log('[RecordingContext] IndexedDB initialized');

        // Initialize upload queue
        const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
        const uploadUrl = `${API_BASE_URL}/api/upload/chunk`;
        await uploadQueueRef.current.init(uploadUrl);
        console.log('[RecordingContext] Upload queue initialized with URL:', uploadUrl);
      } catch (err) {
        console.error('[RecordingContext] Failed to initialize storage:', err);
      }
    };

    initStorage();

    // Subscribe to upload stats changes
    const unsubscribeStats = uploadQueueRef.current.onStatusChange((stats) => {
      setUploadStats(stats);
    });

    // Subscribe to recording completion events
    const unsubscribeRecordingComplete = uploadQueueRef.current.onRecordingComplete(async (recordingId) => {
      console.log('[RecordingContext] 🎉 Recording upload completed:', recordingId);

      try {
        // Update recording status to 'uploaded' in IndexedDB
        const recording = await indexedDBManager.getRecording(recordingId);
        if (recording) {
          const updatedRecording = {
            ...recording,
            status: 'uploaded' as const,
            uploadProgress: 100
          };
          await indexedDBManager.updateRecording(updatedRecording);

          // Update lastCompletedRecording if this was the last one
          if (lastCompletedRecording?.id === recordingId) {
            setLastCompletedRecording(updatedRecording);
          }

          // Update session recordings
          setCurrentSession(prev => {
            if (!prev) return null;
            return {
              ...prev,
              recordings: prev.recordings.map(r =>
                r.id === recordingId ? updatedRecording : r
              )
            };
          });

          console.log('[RecordingContext] ✅ Recording status updated to uploaded:', recordingId);
        }
      } catch (error) {
        console.error('[RecordingContext] ❌ Failed to update recording status:', error);
      }
    });

    return () => {
      unsubscribeStats();
      unsubscribeRecordingComplete();
    };
  }, [lastCompletedRecording]);

  // ✅ FIX #13: Listen for 'recording-stopped' socket event from host
  // When host stops recording, participants receive this event and stop locally WITHOUT finalizing
  useEffect(() => {
    if (!socket) return;

    const handleRecordingStopped = async (data: {
      sessionId: string;
      recordingEndTime: number;
      recordingId: string;
    }) => {
      console.log('[RecordingContext] 📡 Received recording-stopped event from host:', data);

      // Check if we have an active recording
      if (!currentRecordingRef.current) {
        console.log('[RecordingContext] No active recording, ignoring recording-stopped event');
        return;
      }

      // Check if the recording ID matches (in case of multiple recordings in session)
      if (currentRecordingRef.current.id !== data.recordingId) {
        console.log('[RecordingContext] Recording ID mismatch, ignoring recording-stopped event');
        return;
      }

      console.log('[RecordingContext] 🛑 Stopping recording locally (participant) - NO finalization');

      // Stop recording locally WITHOUT triggering backend finalization
      // shouldFinalize=false ensures participant doesn't duplicate the host's finalization
      // ✅ Call via ref to avoid circular dependency (stopRecording defined later in file)
      await stopRecordingRef.current?.(false);
    };

    socket.on('recording-stopped', handleRecordingStopped);

    return () => {
      socket.off('recording-stopped', handleRecordingStopped);
    };
  }, [socket]); // ✅ Removed stopRecording from deps - using ref instead

  // ============================================================================
  // SESSION LIFECYCLE
  // ============================================================================
  // Note: Project creation is now handled atomically by backend via upsert
  // in projectBySession resolver to prevent race condition when multiple
  // participants join simultaneously

  /**
   * Start a session (when user joins studio)
   * Following industry pattern: separate session from recording
   */
  const startSession = useCallback(async (sessionId: string, projectId?: string) => {
    // Check if session already exists to prevent duplicate creation
    if (currentSession?.id === sessionId) {
      console.log('[RecordingContext] Session already started:', sessionId);
      return;
    }

    console.log('[RecordingContext] Starting session:', sessionId);

    // ✅ FIX: Auto-recovery from ERROR state
    if (stateMachineRef.current && stateMachineRef.current.is(SMState.ERROR)) {
      console.warn('[RecordingContext] State machine stuck in ERROR, resetting...');
      await stateMachineRef.current.reset();
    }

    try {
      // Ensure project exists (check existing project first to prevent duplicates on reload)
      let finalProjectId: string | null = projectId || null;

      if (!finalProjectId) {
        // ✅ FIX: Backend now handles project creation atomically with upsert
        // No race condition - multiple participants will get the same project
        try {
          console.log('[RecordingContext] 🔍 Getting project for sessionId:', sessionId);
          const { data } = await getProjectBySession({
            variables: { sessionId: sessionId },
          });

          if (data?.projectBySession?.id) {
            finalProjectId = data.projectBySession.id;
            console.log('[RecordingContext] ✅ Got project:', finalProjectId);
          } else {
            console.error('[RecordingContext] ❌ Backend did not return project - this should not happen!');
            throw new Error('Failed to get/create project from backend');
          }
        } catch (error) {
          console.error('[RecordingContext] ❌ Failed to get project:', error);
          throw error; // Don't continue without a project
        }
      }

      const now = Date.now();
      const session: RecordingSession = {
        id: sessionId,
        title: `Session ${new Date().toLocaleTimeString()}`,
        startTime: now, // Session start time (for this participant, it's when they joined)
        participantJoinTime: now, // When this participant joined the session
        recordings: [],
        totalSize: 0,
        participants: [],
        projectId: finalProjectId
      };

      // CRITICAL: Set ref BEFORE state
      currentSessionRef.current = session;
      setCurrentSession(session);
      localStorage.setItem('activeSessionId', sessionId);

      // Initialize upload queue for this session
      await uploadQueueRef.current.startNewSession(sessionId);

      // Save session to IndexedDB
      await indexedDBManager.saveSession({
        id: sessionId,
        title: session.title,
        startTime: session.startTime,
        recordingIds: [],
        totalSize: 0,
        chunkCount: 0,
        uploadedCount: 0,
        status: 'active',
        projectId: finalProjectId
      });

      console.log('[RecordingContext] Session started:', {
        sessionId,
        projectId: finalProjectId
      });
    } catch (error) {
      console.error('[RecordingContext] Failed to start session:', error);
      throw error;
    }
  }, [currentSession, getProjectBySession]);

  /**
   * End session (when user leaves or clicks "End Session")
   * Triggers upload if timing is "after session"
   */
  const endSession = useCallback(async () => {
    if (!currentSession) {
      console.warn('[RecordingContext] Cannot end session: No active session');
      return;
    }

    console.log('[RecordingContext] Ending session:', currentSession.id);

    // Stop any active recording first
    if (currentRecording && (recordingState === 'recording' || recordingState === 'paused')) {
      console.log('[RecordingContext] Stopping active recording before ending session');
      recordersRef.current.forEach(recorder => recorder.stop());
      recordersRef.current.clear();
      setRecordingState('stopped');
    }

    // All chunks are uploaded during recording (real-time distributed recording)
    // No need to trigger uploads here

    // Mark session as ended
    const endedSession = {
      ...currentSession,
      endTime: Date.now()
    };

    await indexedDBManager.saveSession({
      id: currentSession.id,
      title: currentSession.title,
      startTime: currentSession.startTime,
      endTime: endedSession.endTime,
      recordingIds: currentSession.recordings.map(r => r.id),
      totalSize: currentSession.totalSize,
      chunkCount: 0,
      uploadedCount: 0,
      status: 'ended',
      projectId: currentSession.projectId
    });

    // Clear active session
    localStorage.removeItem('activeSessionId');
    setCurrentSession(null);
    setCurrentRecording(null);

    // ✅ FIX: Clear used recording names (new session = fresh naming)
    usedRecordingNamesRef.current.clear();
    localStorage.removeItem(USED_NAMES_KEY);
    localStorage.removeItem(NAMES_SESSION_KEY);
    console.log('[RecordingContext] 🗑️  Cleared used recording names');

    console.log('[RecordingContext] Session ended');
  }, [currentSession, currentRecording, recordingState, uploadTiming]);

  // Generate unique recording name with suffix if needed
  const generateUniqueRecordingName = useCallback((baseTitle: string): string => {
    // If name hasn't been used, use it as-is
    if (!usedRecordingNamesRef.current.has(baseTitle)) {
      usedRecordingNamesRef.current.add(baseTitle);

      // ✅ FIX: Save to localStorage with session ID (survives page refresh)
      if (currentSessionRef.current) {
        localStorage.setItem(USED_NAMES_KEY, JSON.stringify([...usedRecordingNamesRef.current]));
        localStorage.setItem(NAMES_SESSION_KEY, currentSessionRef.current.id);
        console.log('[RecordingContext] 💾 Saved used name to localStorage:', baseTitle);
      }

      return baseTitle;
    }

    // Find next available suffix
    let suffix = 1;
    let uniqueName = `${baseTitle} (${suffix})`;
    while (usedRecordingNamesRef.current.has(uniqueName)) {
      suffix++;
      uniqueName = `${baseTitle} (${suffix})`;
    }

    usedRecordingNamesRef.current.add(uniqueName);

    // ✅ FIX: Save to localStorage with session ID (survives page refresh)
    if (currentSessionRef.current) {
      localStorage.setItem(USED_NAMES_KEY, JSON.stringify([...usedRecordingNamesRef.current]));
      localStorage.setItem(NAMES_SESSION_KEY, currentSessionRef.current.id);
      console.log('[RecordingContext] 💾 Saved used name to localStorage:', uniqueName);
    }

    return uniqueName;
  }, []);

  // ============================================================================
  // CHUNK HANDLING
  // ============================================================================

  /**
   * Handle chunk from recorder - link to current recording and upload
   * Following industry pattern: chunks linked to recordings, not sessions
   * CRITICAL: Uses refs instead of state to avoid closure issues
   */
  const handleChunk = useCallback(async (chunk: RecordingChunk) => {
    // Use refs to get current values (avoids state closure issues)
    const recording = currentRecordingRef.current;
    const session = currentSessionRef.current;

    if (!recording || !session) {
      console.warn('[RecordingContext] ❌ Cannot handle chunk: No active recording', {
        hasRecording: !!recording,
        hasSession: !!session,
        chunkId: chunk.id
      });
      return;
    }

    try {
      console.log('📦 [RecordingContext] ✅ Chunk received:', {
        id: chunk.id,
        size: chunk.blob.size,
        type: chunk.streamType,
        recordingId: recording.id,
        sessionId: session.id,
        currentChunkCount: recording.chunkIds.length,
      });

      // ✅ REMOVED: Don't save chunk here - it will be saved in addChunk() with properly extracted chunkIndex
      // The chunk MUST be saved only once to avoid conflicts between chunk.chunkIndex and extracted index from ID

      // Update recording with chunk ID and size
      // ✅ CRITICAL FIX: Read from ref to prevent race condition when multiple chunks arrive simultaneously
      const currentRec = currentRecordingRef.current;
      if (!currentRec) {
        console.error('[RecordingContext] currentRecordingRef is null, cannot update recording');
        return;
      }

      const updatedRecording: Recording = {
        ...currentRec,
        chunkIds: [...currentRec.chunkIds, chunk.id],
        totalSize: currentRec.totalSize + chunk.blob.size
      };

      // ✅ CRITICAL: Update ref SYNCHRONOUSLY so stopRecording gets accurate count
      currentRecordingRef.current = updatedRecording;

      setCurrentRecording(updatedRecording);
      console.log('💾 [RecordingContext] Updating recording in IndexedDB...');
      await indexedDBManager.updateRecording(updatedRecording);
      console.log('✅ [RecordingContext] Recording updated in IndexedDB');

      // Update session in memory
      setCurrentSession(prev => {
        if (!prev) return null;
        return {
          ...prev,
          recordings: prev.recordings.map(r =>
            r.id === updatedRecording.id ? updatedRecording : r
          ),
          totalSize: prev.totalSize + chunk.blob.size
        };
      });

      // Always upload chunks during recording (real-time distributed recording)
      // Calculate session-based timing
      const chunkStartTime = chunk.timestamp;
      const sessionStartTime = session.startTime;
      const participantJoinTime = session.participantJoinTime;
      const sessionOffset = chunkStartTime - sessionStartTime;
      const participantOffset = chunkStartTime - participantJoinTime;

      console.log('📤 [RecordingContext] Starting chunk upload...', {
        chunkId: chunk.id,
      });

      console.log('🔄 [RecordingContext] Calling uploadQueue.addChunk...');
      await uploadQueueRef.current.addChunk(
        chunk.id,
        chunk.blob,
        {
          participantId: chunk.participantId,
          streamType: chunk.streamType,
          timestamp: chunk.timestamp,
          sessionId: session.id,
          recordingId: recording.id,
          sourceStartOffset: chunk.sourceStartOffset, // When source started relative to recording
          // Session-based timing (for distributed recording sync)
          sessionStartTime,
          chunkStartTime,
          participantJoinTime,
          sessionOffset,
          participantOffset,
        }
      );
      console.log('✅ [RecordingContext] Chunk queued for upload:', {
        chunkId: chunk.id,
        sessionOffset,
        participantOffset,
      });
    } catch (error) {
      console.error('❌ [RecordingContext] Failed to handle chunk:', {
        error,
        errorMessage: error instanceof Error ? error.message : String(error),
        errorStack: error instanceof Error ? error.stack : undefined,
        chunkId: chunk.id,
        streamType: chunk.streamType,
      });
    }

    console.log('✅ [RecordingContext] handleChunk completed for:', chunk.id);
  }, []); // ✅ FIX #8: No dependencies - all values use refs to avoid stale closures

  // ============================================================================
  // RECORDING LIFECYCLE
  // ============================================================================

  /**
   * Start recording within current session
   * Following industry pattern: session contains multiple recordings
   */
  const startRecording = useCallback(async (
    streams: RecordingStreams,
    sharedRecordingId?: string,
    sharedQualitySettings?: Partial<RecordingQualitySettings>
  ) => {
    // ✅ FIX: Use ref instead of state to avoid React batching delay
    // When session is just initialized, state might not be updated yet but ref is
    if (!currentSessionRef.current) {
      throw new Error('Cannot start recording: No active session. Call startSession() first.');
    }

    const session = currentSessionRef.current;

    // ✅ FIX: Auto-recovery from ERROR or STOPPED state before starting
    if (stateMachineRef.current) {
      const currentState = stateMachineRef.current.getState();

      if (currentState === SMState.ERROR || currentState === SMState.STOPPED) {
        console.warn('[RecordingContext] State machine in', currentState, '- resetting to IDLE before start...');
        await stateMachineRef.current.reset();
      }
    }

    // ✅ CRITICAL: Prevent double-start (check state machine, not just React state)
    if (stateMachineRef.current &&
        (stateMachineRef.current.is(SMState.RECORDING) || stateMachineRef.current.is(SMState.PAUSED))) {
      console.warn('[RecordingContext] Recording already in progress (state machine check), ignoring start request', {
        stateMachineState: stateMachineRef.current.getState(),
        reactState: recordingState
      });
      return;
    }

    if (recordingState === 'recording' || recordingState === 'paused') {
      console.warn('[RecordingContext] Recording already in progress (react state check), ignoring start request');
      return;
    }

    // ✅ CRITICAL: Check if recorders already exist (shouldn't happen, but safety check)
    if (recordersRef.current.size > 0) {
      console.error('[RecordingContext] ⚠️  Recorders already exist! Cleaning up before starting...');
      // Clean up existing recorders before starting new ones
      const stopPromises: Promise<void>[] = [];
      recordersRef.current.forEach((recorder) => {
        try {
          stopPromises.push(recorder.stop()); // ✅ Collect promises
        } catch (e) {
          console.error('[RecordingContext] Error stopping existing recorder:', e);
        }
      });

      // ✅ CRITICAL: Wait for all recorders to stop before clearing and continuing
      try {
        await Promise.all(stopPromises);
        console.log('[RecordingContext] ✅ Old recorders stopped successfully');
      } catch (e) {
        console.error('[RecordingContext] Error waiting for recorders to stop:', e);
      }

      recordersRef.current.clear();
    }

    // ✅ Use shared quality settings from broadcast (for distributed recording)
    // or fall back to local quality settings (for solo recording)
    const effectiveQualitySettings = sharedQualitySettings
      ? { ...qualitySettings, ...sharedQualitySettings }
      : qualitySettings;

    // ✅ FIX #8 (PROPER ARCHITECTURE): Automatic upload timing determination
    // PRINCIPLE: Upload timing is determined by RECORDING TYPE, not user preference
    //
    // - Distributed recording (sharedRecordingId exists) → ALWAYS 'during' (required for Riverside.fm pattern)
    // - Solo recording (no sharedRecordingId) → Use user preference ('during' or 'after')
    //
    // This eliminates the architectural flaw where user preference could break distributed recordings
    const effectiveUploadTiming = sharedRecordingId ? 'during' : uploadTiming;
    effectiveUploadTimingRef.current = effectiveUploadTiming;

    console.log('[RecordingContext] 📊 Upload timing determined automatically:', {
      recordingType: sharedRecordingId ? 'DISTRIBUTED' : 'SOLO',
      effectiveUploadTiming,
      userPreference: uploadTiming,
      overridden: sharedRecordingId && uploadTiming !== 'during',
      reason: sharedRecordingId
        ? 'Distributed recording - MUST upload during (all participants)'
        : 'Solo recording - respecting user preference'
    });

    // ✅ PHASE 2: Use state machine for atomic transitions
    const sm = stateMachineRef.current;
    if (!sm) {
      throw new Error('State machine not initialized');
    }

    try {
      // Transition: idle → initializing
      await sm.transition(RecordingEvent.INITIALIZE);

      console.log('[RecordingContext] Starting recording...', {
        sessionId: session.id,
        mode: recordingMode,
        sharedRecordingId: sharedRecordingId || 'new',
        effectiveUploadTiming,  // ✅ Log the effective upload timing
        usingSharedQuality: !!sharedQualitySettings,
        qualitySettings: effectiveQualitySettings,
        streams: {
          camera: !!streams.camera,
          screen: !!streams.screen,
          audio: !!streams.audio,
        },
      });

      // Generate unique title with suffix if needed
      const uniqueTitle = generateUniqueRecordingName(recordingTitle);

      // Create new Recording entity
      // ✅ Use shared recordingId if provided (for participants in distributed recording)
      const recording: Recording = {
        id: sharedRecordingId || `rec_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        sessionId: session.id,
        projectId: session.projectId,
        title: uniqueTitle,
        startTime: Date.now(),
        pausedTime: 0,
        chunkIds: [],
        totalSize: 0,
        status: 'recording',
        uploadProgress: 0,
        isDistributed: !!sharedRecordingId, // ✅ FIX #13: Set explicit flag based on sharedRecordingId
      };

      // Save to IndexedDB
      await indexedDBManager.saveRecording(recording);

      // Add to session
      setCurrentSession(prev => ({
        ...prev!,
        recordings: [...prev!.recordings, recording],
        currentRecordingId: recording.id
      }));

      // CRITICAL: Set ref BEFORE state to ensure handleChunk has immediate access
      currentRecordingRef.current = recording;
      setCurrentRecording(recording);
      setLastCompletedRecording(null);  // Clear previous recording
      recordingStartTimeRef.current = Date.now();

      console.log('[RecordingContext] Recording entity created:', recording.id);

      // ✅ PHASE 2: Start crash recovery persistence
      crashRecoveryManager.startPersisting({
        recordingId: recording.id,
        sessionId: session.id,
        recordingState: 'recording',
        startTime: recording.startTime,
        pausedTime: 0,
        chunkIds: [],
        totalSize: 0,
        title: recording.name || uniqueTitle,
        lastUpdated: Date.now(),
        projectId: recording.projectId
      });

      // Transition: initializing → ready
      await sm.transition(RecordingEvent.READY);

      // ✅ CRITICAL: Protect streams from cleanup during recording
      console.log('[RecordingContext] 🛡️ Protecting streams from cleanup');
      window.dispatchEvent(new CustomEvent('recording-state-change', {
        detail: { recording: true }
      }));

      // Transition: ready → recording
      await sm.transition(RecordingEvent.START);

      // Create MediaRecorders based on recording mode and available streams
      const recorders: LocalRecorder[] = [];

      // Camera recording
      if (recordingMode === 'audio-video' && streams.camera) {
        // Get device name from stream (if available)
        const videoTrack = streams.camera.getVideoTracks()[0];
        const cameraName = videoTrack?.label || 'Camera';

        const cameraRecorder = new LocalRecorder({
          stream: streams.camera,
          participantId: user?.id || 'unknown',  // ✅ Use actual user ID
          streamType: 'camera',
          qualitySettings: effectiveQualitySettings,
          onChunk: handleChunk,
          onError: (error) => {
            console.error('[RecordingContext] Camera recorder error:', error);
          },
          recordingId: recording.id,
          sourceId: 'camera-1', // ✅ Unique identifier for matching waveforms to tracks
          sourceName: cameraName,
          enableWaveform: false, // ❌ Disabled: Web Audio API can't decode video containers
        });

        await cameraRecorder.start();
        recordersRef.current.set('camera', cameraRecorder);
        recorders.push(cameraRecorder);
        console.log('[RecordingContext] Camera recorder started');
      }

      // Screen recording
      if (recordingMode === 'audio-video' && streams.screen) {
        // Get device name from stream (if available)
        const videoTrack = streams.screen.getVideoTracks()[0];
        const screenName = videoTrack?.label || 'Screen Share';

        const screenRecorder = new LocalRecorder({
          stream: streams.screen,
          participantId: user?.id || 'unknown',  // ✅ Use actual user ID
          streamType: 'screen',
          qualitySettings: effectiveQualitySettings,
          onChunk: handleChunk,
          onError: (error) => {
            console.error('[RecordingContext] Screen recorder error:', error);
          },
          recordingId: recording.id,
          sourceId: 'screen-1', // ✅ Unique identifier for matching waveforms to tracks
          sourceName: screenName,
          enableWaveform: false, // ❌ Disabled: Web Audio API can't decode video containers
        });

        await screenRecorder.start();
        recordersRef.current.set('screen', screenRecorder);
        recorders.push(screenRecorder);
        console.log('[RecordingContext] Screen recorder started');
      }

      // Audio recording
      if (streams.audio) {
        // Get device name from stream (if available)
        const audioTrack = streams.audio.getAudioTracks()[0];
        const micName = audioTrack?.label || 'Microphone';

        const audioRecorder = new LocalRecorder({
          stream: streams.audio,
          participantId: user?.id || 'unknown',  // ✅ Use actual user ID
          streamType: 'audio',
          qualitySettings: effectiveQualitySettings,
          onChunk: handleChunk,
          onError: (error) => {
            console.error('[RecordingContext] Audio recorder error:', error);
          },
          recordingId: recording.id, // ✅ NEW: For waveform upload
          sourceId: 'audio-1', // ✅ Unique identifier for matching waveforms to tracks
          sourceName: micName, // ✅ NEW: Device name for waveform
          enableWaveform: true, // ✅ NEW: Enable waveform for audio
        });

        await audioRecorder.start();
        recordersRef.current.set('audio', audioRecorder);
        recorders.push(audioRecorder);
        console.log('[RecordingContext] Audio recorder started');
      }

      if (recorders.length === 0) {
        throw new Error('No streams available to record');
      }

      console.log('🎬 [RecordingContext] ✅ Recording started successfully:', {
        recordingId: recording.id,
        recorderCount: recorders.length,
        recorderTypes: Array.from(recordersRef.current.keys()),
        uploadTiming: effectiveUploadTiming,  // ✅ FIX #8: Show effective upload timing (not user preference)
        startTime: recording.startTime,
      });

      // ✅ FIX #4.4: Start quota monitoring during recording
      try {
        const stopQuotaMonitoring = await indexedDBManager.monitorQuotaDuringRecording(
          (percentUsed) => {
            // Low storage warning (80-90%)
            console.warn(`[RecordingContext] ⚠️ Storage ${percentUsed.toFixed(0)}% full - recording may stop soon`);
            showToast('warning', `Storage ${percentUsed.toFixed(0)}% full - recording may stop soon`);
          },
          async () => {
            // Quota exceeded (>90%) - must stop recording
            console.error('[RecordingContext] ❌ Storage quota exceeded - stopping recording');
            showToast('error', 'Storage full - recording stopped');

            try {
              await stopRecording(false); // Don't finalize (incomplete recording)
            } catch (error) {
              console.error('[RecordingContext] Error stopping recording due to quota:', error);
            }
          }
        );

        // Store cleanup function in ref so we can call it when recording stops
        quotaMonitoringCleanupRef.current = stopQuotaMonitoring;

        console.log('[RecordingContext] ✅ Quota monitoring started');
      } catch (error) {
        console.error('[RecordingContext] Failed to start quota monitoring:', error);
        // Continue anyway - recording can still work
      }

      // ✅ REMOVED: Socket emit moved to UI layer (HostView) to prevent participants from emitting
      // Socket communication should only happen from host's UI, not from shared recording context

      // ✅ Return the recording object so caller can get the ID immediately (avoid state timing issues)
      return recording;
    } catch (error) {
      console.error('[RecordingContext] Failed to start recording:', error);

      // ✅ PHASE 2: Transition to ERROR state
      if (sm) {
        try {
          await sm.transition(RecordingEvent.ERROR);
        } catch (smError) {
          console.error('[RecordingContext] State machine error transition failed:', smError);
        }
      }

      // ✅ PHASE 2: Stop crash recovery persistence
      crashRecoveryManager.stopPersisting();

      setRecordingState('idle');
      setCurrentRecording(null);

      // ✅ CRITICAL: Unprotect streams on error
      console.log('[RecordingContext] 🔓 Unprotecting streams (error occurred)');
      window.dispatchEvent(new CustomEvent('recording-state-change', {
        detail: { recording: false }
      }));

      // Cleanup any started recorders
      recordersRef.current.forEach((recorder) => recorder.stop());
      recordersRef.current.clear();

      throw error;
    }
  }, [recordingTitle, recordingMode, qualitySettings, generateUniqueRecordingName, handleChunk, socket]); // ✅ Removed currentSession - using currentSessionRef instead

  /**
   * Stop recording - finalize the Recording entity
   * Following industry pattern: recordings can be stopped independently from session
   */
  // ✅ FIX #13: Add shouldFinalize parameter to prevent duplicate finalization from participants
  // In distributed recording: Host calls stopRecording(true), Participant calls stopRecording(false)
  const stopRecording = useCallback(async (shouldFinalize: boolean = true) => {
    // ✅ FIX: Use ref instead of state to avoid React batching delay
    if (!currentRecordingRef.current) {
      console.warn('[RecordingContext] Cannot stop recording: No active recording');
      return;
    }

    const recording = currentRecordingRef.current;

    // ✅ PHASE 2: Get state machine
    const sm = stateMachineRef.current;

    try {
      // Transition: recording/paused → stopping
      if (sm) {
        await sm.transition(RecordingEvent.STOP);
      }

      const recordingDuration = Date.now() - recording.startTime;
      console.log('⏹️ [RecordingContext] Stopping recording:', {
        recordingId: recording.id,
        duration: `${(recordingDuration / 1000).toFixed(1)}s`,
        currentChunkCount: recording.chunkIds.length,
        shouldFinalize, // ✅ FIX #13: Log whether this stop will trigger finalization
      });

      // Stop all MediaRecorders and wait for them to emit final chunks
      console.log('[RecordingContext] Stopping', recordersRef.current.size, 'recorders...');
      const stopPromises: Promise<void>[] = [];

      recordersRef.current.forEach((recorder, key) => {
        console.log('[RecordingContext] Stopping', key, 'recorder');
        stopPromises.push(recorder.stop()); // Wait for onstop event
      });

      // Wait for all recorders to finish emitting chunks AND processing them
      // ✅ LocalRecorder.stop() now waits for all chunk promises internally
      await Promise.all(stopPromises);

      // All recorders stopped - chunk processing complete via LocalRecorder promise resolution

      const finalChunkCount = currentRecordingRef.current?.chunkIds.length || 0;
      const finalDuration = Date.now() - recording.startTime;
      console.log('✅ [RecordingContext] All recorders stopped, all chunks fully processed:', {
        finalChunkCount,
        totalDuration: `${(finalDuration / 1000).toFixed(1)}s`,
        expectedChunks: Math.ceil(finalDuration / 10000), // Should be ~1 chunk per 10 seconds
      });
      recordersRef.current.clear();

      // ✅ FIX #4.4: Stop quota monitoring
      if (quotaMonitoringCleanupRef.current) {
        console.log('[RecordingContext] Stopping quota monitoring');
        quotaMonitoringCleanupRef.current();
        quotaMonitoringCleanupRef.current = null;
      }

      // ✅ CRITICAL: Unprotect streams after recording stops
      console.log('[RecordingContext] 🔓 Unprotecting streams');
      window.dispatchEvent(new CustomEvent('recording-state-change', {
        detail: { recording: false }
      }));

      // ✅ REMOVED: Socket emit moved to UI layer (HostView) to prevent participants from emitting
      // Socket communication should only happen from host's UI, not from shared recording context

      // Finalize recording with GUARANTEED endTime
      const endTime = Date.now();
      // ✅ CRITICAL: Read from REF (not state) to get latest chunkIds after promise resolution
      const finalRecording: Recording = {
        ...currentRecordingRef.current, // ✅ Use ref for up-to-date chunk count
        endTime: endTime,  // CRITICAL: Always set endTime to stop timer
        status: 'uploading' // Always uploading during recording (real-time distributed recording)
      };

      await indexedDBManager.updateRecording(finalRecording);

      // ✅ PHASE 2: Transition to final stopped state
      if (sm) {
        await sm.transition(RecordingEvent.STOP); // stopping → stopped
      }

      // ✅ PHASE 2: Stop crash recovery persistence (recording successfully stopped)
      crashRecoveryManager.stopPersisting();

      // ✅ INDUSTRY STANDARD: Wait for uploads to complete before finalizing
      // This eliminates backend retries and ensures chunks exist when backend queries
      try {
        console.log('[RecordingContext] ⏳ Waiting for uploads to complete before finalizing...');

        // ✅ CRITICAL: Tell upload manager "no more chunks coming"
        console.log('[RecordingContext] 🛑 Marking recording as stopped with chunk count:', finalRecording.chunkIds.length);
        uploadQueueRef.current.markRecordingStopped(
          finalRecording.id,
          finalRecording.chunkIds.length
        );

        // ✅ FIX: Wait indefinitely for uploads (no timeout) - matches Riverside.fm pattern
        const result = await uploadQueueRef.current.waitForRecordingUploads(
          finalRecording.id,
          finalRecording.chunkIds.length
        );

        console.log('[RecordingContext] ✅ All local uploads complete!', {
          success: result.success,
          uploadedCount: result.uploadedCount,
          expectedCount: finalRecording.chunkIds.length
        });
      } catch (error) {
        console.error('[RecordingContext] ❌ Upload error:', error);
        // Show error but continue with finalization - backend will check for missing chunks
        showToast('warning', 'Some chunks failed to upload. Recording may be incomplete.');
      }

      // ✅ ONLY finalize if shouldFinalize is true
      // ✅ FIX #13: Check shouldFinalize - prevents duplicate finalization from participants in distributed recording
      if (shouldFinalize) {
        // CRITICAL: Create Recording in backend MongoDB via GraphQL
        // Try BOTH directions: session.projectId AND project where project.sessionId === session.id
        // ✅ FIX #9: Use currentSessionRef.current instead of currentSession state to avoid stale closure
        if (currentSessionRef.current) {
        let projectId: string | null = null;

        // Method 1: Check if session has projectId
        if (currentSessionRef.current.projectId && typeof currentSessionRef.current.projectId === 'string') {
          // Clean up ObjectId prefix if present (handle both "project_" prefix and clean IDs)
          const cleanProjectId = currentSessionRef.current.projectId.replace(/^project_/, '');
          const cleanSessionId = currentSessionRef.current.id.replace(/^session_/, '');

          // Validate it's a valid MongoDB ObjectId (24 hex characters)
          if (/^[a-f0-9]{24}$/i.test(cleanProjectId) && cleanProjectId !== cleanSessionId) {
            projectId = cleanProjectId;
            console.log('[RecordingContext] ✅ Found projectId from session.projectId:', projectId);
          } else {
            console.warn('[RecordingContext] ⚠️  Invalid projectId or same as sessionId - trying fallback...');
          }
        }

        // Method 2 (FALLBACK): If no valid projectId, try to find project by sessionId
        if (!projectId) {
          try {
            console.log('[RecordingContext] 🔍 Trying fallback: looking up project by sessionId...');
            const { data } = await getProjectBySession({
              variables: { sessionId: currentSessionRef.current.id },
            });

            if (data?.projectBySession?.id) {
              projectId = data.projectBySession.id;
              console.log('[RecordingContext] ✅ Found projectId from projectBySession query:', projectId);
            } else {
              console.warn('[RecordingContext] ⚠️  No project found for this session');
            }
          } catch (error) {
            console.error('[RecordingContext] ❌ Failed to query projectBySession:', error);
          }
        }

        // If we found a projectId (either way), finalize the recording via queue-based pipeline
        if (projectId) {
          try {
            console.log('[RecordingContext] Finalizing recording in backend via GraphQL...');

            // ✅ PHASE 3: Queue-based finalization - backend waits for all chunks, then creates Recording
            // ✅ FIX #13: For distributed recordings, don't send expectedChunkCount
            // Host only knows their own chunk count, not total from all participants
            // Backend will use chunk count stabilization to detect when all uploads complete
            const isDistributedRecording = finalRecording.isDistributed || false;

            const result = await finalizeRecording({
              variables: {
                input: {
                  tempRecordingId: finalRecording.id, // Frontend's temporary ID (rec_timestamp_random)
                  sessionId: currentSessionRef.current.id,
                  projectId: projectId,
                  participantId: user?.id || 'unknown',  // ✅ Use actual user ID
                  duration: endTime - finalRecording.startTime - finalRecording.pausedTime, // in milliseconds
                  name: finalRecording.title,
                  // ✅ FIX #13: Only send expectedChunkCount for solo recordings
                  // For distributed recordings, backend uses chunk stabilization logic
                  expectedChunkCount: isDistributedRecording ? undefined : finalRecording.chunkIds.length,
                },
              },
            });

            console.log('[RecordingContext] ✅ Recording finalization queued:', result.data?.finalizeRecording);
          } catch (error: any) {
            console.error('[RecordingContext] ❌ Failed to finalize recording:', error);

            // Show error notification to user
            showToast('error', 'Failed to save recording to cloud. Recording stored locally for retry.');

            // Don't throw - we still want local recording to be saved
          }
        } else {
          console.warn('[RecordingContext] ⚠️  No project linked to session (tried both directions), skipping backend recording creation');

          // Show warning to user that recording is local-only
          showToast('warning', 'Recording saved locally only. Link this session to a project to save to cloud.');
        }
        } else {
          // ✅ FIX #9: This should now rarely happen since we use currentSessionRef.current
          console.warn('[RecordingContext] ⚠️  No currentSession (ref), skipping backend recording creation');
          showToast('warning', 'Recording saved locally only. Start a session to save to cloud.');
        }
      } else if (!shouldFinalize) {
        // ✅ FIX #13: Participant in distributed recording - skip finalization (only host finalizes)
        console.log('[RecordingContext] 🚫 Skipping finalization (shouldFinalize=false) - participant in distributed recording');
        console.log('[RecordingContext] 💾 Recording stopped locally. Host will finalize for all participants.');
      }

      // CRITICAL: Set lastCompletedRecording BEFORE clearing currentRecording
      // This preserves the data for UI display
      setLastCompletedRecording(finalRecording);
      setCurrentRecording(null);

      // Clear refs
      currentRecordingRef.current = null;

      // Update session
      setCurrentSession(prev => {
        if (!prev) return null;
        return {
          ...prev,
          recordings: prev.recordings.map(r =>
            r.id === finalRecording.id ? finalRecording : r
          ),
          currentRecordingId: undefined
        };
      });

      console.log('[RecordingContext] Recording stopped and preserved:', {
        id: finalRecording.id,
        status: finalRecording.status,
        endTime: finalRecording.endTime,
        duration: (finalRecording.endTime || Date.now()) - finalRecording.startTime - finalRecording.pausedTime,
        chunks: finalRecording.chunkIds.length
      });
    } catch (error) {
      console.error('[RecordingContext] Failed to stop recording:', error);

      // ✅ PHASE 2: Transition to ERROR state
      if (sm) {
        try {
          await sm.transition(RecordingEvent.ERROR);
        } catch (smError) {
          console.error('[RecordingContext] State machine error transition failed:', smError);
        }
      }

      // ✅ PHASE 2: Stop crash recovery persistence
      crashRecoveryManager.stopPersisting();

      // ✅ CRITICAL: Always unprotect streams on error
      console.log('[RecordingContext] 🔓 Unprotecting streams (error occurred)');
      window.dispatchEvent(new CustomEvent('recording-state-change', {
        detail: { recording: false }
      }));

      throw error;
    }
  }, [socket]); // ✅ FIX #8: Removed uploadTiming - using effectiveUploadTimingRef instead

  // ✅ FIX #13: Update ref when stopRecording changes (for socket listener access)
  stopRecordingRef.current = stopRecording;

  /**
   * Upload and finalize a recording (for manual retry scenarios)
   * This method is called when user manually triggers upload/retry after failed upload
   *
   * Flow:
   * 1. Resume upload queue (chunks already in IndexedDB from recording)
   * 2. Wait for all chunks to upload
   * 3. Call finalization GraphQL mutation
   * 4. Update recording status to 'completed'
   */
  const uploadAndFinalizeRecording = useCallback(async (recordingId: string) => {
    try {
      console.log('[RecordingContext] Starting manual upload and finalization for recording:', recordingId);

      // Get recording from IndexedDB
      const recording = await indexedDBManager.getRecording(recordingId);
      if (!recording) {
        console.error('[RecordingContext] Recording not found:', recordingId);
        showToast('error', 'Recording not found');
        return;
      }

      console.log('[RecordingContext] Found recording with', recording.chunkIds.length, 'chunks');

      // Ensure upload queue is resumed (in case it was paused)
      uploadQueueRef.current.resume();

      // Update recording status to uploading
      const updatedRecording = { ...recording, status: 'uploading' as const };
      await indexedDBManager.updateRecording(updatedRecording);
      setCurrentRecording(updatedRecording);

      showToast('info', 'Uploading recording chunks...');

      // ✅ FIX: Wait indefinitely for uploads (no timeout) - matches Riverside.fm pattern
      try {
        console.log('[RecordingContext] ⏳ Waiting for', recording.chunkIds.length, 'chunks to upload...');
        const result = await uploadQueueRef.current.waitForRecordingUploads(
          recordingId,
          recording.chunkIds.length
        );
        console.log('[RecordingContext] ✅ All chunks uploaded!', {
          success: result.success,
          uploadedCount: result.uploadedCount
        });
      } catch (error) {
        console.error('[RecordingContext] ❌ Upload error:', error);
        showToast('error', 'Upload failed. Some chunks may not have uploaded.');
        throw error;
      }

      // Now finalize the recording in backend
      if (!currentSession) {
        console.warn('[RecordingContext] No current session, cannot finalize');
        showToast('warning', 'Recording uploaded but not linked to a session');
        return;
      }

      let projectId: string | null = null;

      // Method 1: Check if session has projectId
      if (currentSession.projectId && typeof currentSession.projectId === 'string') {
        const cleanProjectId = currentSession.projectId.replace(/^project_/, '');
        const cleanSessionId = currentSession.id.replace(/^session_/, '');

        if (/^[a-f0-9]{24}$/i.test(cleanProjectId) && cleanProjectId !== cleanSessionId) {
          projectId = cleanProjectId;
          console.log('[RecordingContext] ✅ Found projectId from session.projectId:', projectId);
        } else {
          console.warn('[RecordingContext] ⚠️  Invalid projectId or same as sessionId - trying fallback...');
        }
      }

      // Method 2 (FALLBACK): If no valid projectId, try to find project by sessionId
      if (!projectId) {
        try {
          console.log('[RecordingContext] 🔍 Trying fallback: looking up project by sessionId...');
          const { data } = await getProjectBySession({
            variables: { sessionId: currentSession.id },
          });

          if (data?.projectBySession?.id) {
            projectId = data.projectBySession.id;
            console.log('[RecordingContext] ✅ Found projectId from projectBySession query:', projectId);
          } else {
            console.warn('[RecordingContext] ⚠️  No project found for this session');
          }
        } catch (error) {
          console.error('[RecordingContext] ❌ Failed to query projectBySession:', error);
        }
      }

      if (!projectId) {
        console.warn('[RecordingContext] No project linked to session, cannot finalize');
        showToast('warning', 'Recording uploaded but not linked to a project');
        return;
      }

      // Finalize via GraphQL
      console.log('[RecordingContext] Finalizing recording in backend...');
      const endTime = recording.endTime || Date.now();

      try {
        const result = await finalizeRecording({
          variables: {
            input: {
              tempRecordingId: recording.id,
              sessionId: currentSession.id,
              projectId: projectId,
              participantId: user?.id || 'unknown',
              duration: endTime - recording.startTime - recording.pausedTime,
              name: recording.title,
              expectedChunkCount: recording.chunkIds.length,
            },
          },
        });

        console.log('[RecordingContext] ✅ Recording finalization queued:', result.data?.finalizeRecording);
        showToast('success', 'Recording uploaded and finalized!');

        // Update recording status to completed
        const finalizedRecording = { ...updatedRecording, status: 'completed' as const };
        await indexedDBManager.updateRecording(finalizedRecording);
        setCurrentRecording(finalizedRecording);
      } catch (error: any) {
        console.error('[RecordingContext] ❌ Failed to finalize recording:', error);
        showToast('error', 'Failed to finalize recording. Chunks are uploaded but not linked.');
        throw error;
      }
    } catch (error) {
      console.error('[RecordingContext] Failed to upload and finalize recording:', error);
      throw error;
    }
  }, [currentSession, user, finalizeRecording, getProjectBySession, showToast]);

  /**
   * ✅ NEW: Add source to active recording (for mid-recording screen share, etc.)
   * Calculates source start offset for proper sync in backend processing
   */
  const addSourceToRecording = useCallback(async (
    sourceType: 'screen' | 'camera' | 'audio',
    stream: MediaStream
  ) => {
    if (recordingState !== 'recording') {
      throw new Error('Cannot add source: not currently recording');
    }

    if (!currentRecording) {
      throw new Error('Cannot add source: no active recording');
    }

    // ✅ FIX #12: Check if recorder already exists - replace stream instead of recreating
    if (recordersRef.current.has(sourceType)) {
      console.log(`[RecordingContext] ${sourceType} recorder already exists, replacing stream (device switch)`);
      const existingRecorder = recordersRef.current.get(sourceType);

      if (existingRecorder) {
        try {
          // Use replaceStream instead of stopping and recreating
          existingRecorder.replaceStream(stream);
          console.log(`✅ [RecordingContext] ${sourceType} recorder stream replaced (device switch handled)`);
          return; // Done - stream replaced in existing recorder
        } catch (error) {
          console.error(`[RecordingContext] Failed to replace stream, will recreate recorder:`, error);
          // Fallback: stop and recreate if replace fails
          await existingRecorder.stop();
          recordersRef.current.delete(sourceType);
        }
      }
    }

    // Create new recorder (either first time or fallback after failed replace)
    try {
      // Calculate source start offset (time since recording started, minus paused time)
      const now = Date.now();
      const sourceStartOffset = now - currentRecording.startTime - currentRecording.pausedTime;

      console.log(`[RecordingContext] Adding ${sourceType} to active recording:`, {
        recordingId: currentRecording.id,
        sourceStartOffset,
        recordingStartTime: currentRecording.startTime,
        pausedTime: currentRecording.pausedTime,
      });

      // Get device name from stream (if available)
      const tracks = sourceType === 'audio' ? stream.getAudioTracks() : stream.getVideoTracks();
      const deviceLabel = tracks[0]?.label || sourceType;

      // Generate unique sourceId (count existing recorders of this type)
      let sourceIndex = 1;
      const existingKeys = Array.from(recordersRef.current.keys());
      const sameTypeCount = existingKeys.filter(key => {
        const normalizedKey = key.replace(/\d+$/, ''); // Remove trailing numbers
        const normalizedSourceType = sourceType === 'audio' ? 'audio' : sourceType;
        return normalizedKey === normalizedSourceType;
      }).length;
      sourceIndex = sameTypeCount + 1;

      const sourceId = `${sourceType}-${sourceIndex}`;

      // Create new recorder with source start offset
      const recorder = new LocalRecorder({
        stream,
        participantId: user?.id || 'unknown',
        streamType: sourceType,
        qualitySettings,
        onChunk: handleChunk,
        sourceStartOffset, // ✅ Track when this source started
        onError: (error) => {
          console.error(`[RecordingContext] ${sourceType} recorder error:`, error);
        },
        recordingId: currentRecording.id,
        sourceId, // ✅ Unique identifier for matching waveforms to tracks (e.g., 'audio-1', 'audio-2')
        sourceName: deviceLabel,
        enableWaveform: sourceType === 'audio', // Only enable for pure audio sources
      });

      // Start recording immediately
      await recorder.start();
      recordersRef.current.set(sourceType, recorder);

      console.log(`✅ [RecordingContext] ${sourceType} recorder added mid-recording (offset: ${sourceStartOffset}ms)`);
    } catch (error) {
      console.error(`[RecordingContext] Failed to add ${sourceType} to recording:`, error);
      throw error;
    }
  }, [recordingState, currentRecording, qualitySettings, user, handleChunk]);

  /**
   * ✅ FIX #3: Replace a recorder's stream after WebRTC reconnection
   * This prevents silent recordings when the WebRTC stream is replaced during reconnection
   */
  const replaceRecorderStream = useCallback((
    streamType: 'camera' | 'screen' | 'audio',
    newStream: MediaStream
  ) => {
    const recorder = recordersRef.current.get(streamType);

    if (!recorder) {
      console.warn(`[RecordingContext] Cannot replace stream: No ${streamType} recorder exists`);
      return;
    }

    if (recordingState !== 'recording' && recordingState !== 'paused') {
      console.warn(`[RecordingContext] Cannot replace stream: Not recording (state: ${recordingState})`);
      return;
    }

    try {
      console.log(`[RecordingContext] Replacing ${streamType} recorder stream after WebRTC reconnection:`, {
        oldStreamId: recorder.getLocalStream?.()?.id || 'unknown',
        newStreamId: newStream.id,
        recordingState,
      });

      // Call the replaceStream method on the LocalRecorder
      recorder.replaceStream(newStream);

      console.log(`✅ [RecordingContext] ${streamType} recorder stream replaced successfully`);
    } catch (error) {
      console.error(`[RecordingContext] ❌ Failed to replace ${streamType} stream:`, error);
      // Don't throw - stream replacement failure shouldn't break the app
    }
  }, [recordingState]);

  /**
   * Pause recording - preserves timeline
   * Following industry pattern: Zoom-style pause preserves gaps in timeline
   */
  const pauseRecording = useCallback(() => {
    if (recordingState !== 'recording' || !currentRecording) {
      console.warn('[RecordingContext] Cannot pause: Not currently recording');
      return;
    }

    try {
      console.log('[RecordingContext] Pausing recording:', currentRecording.id);

      // Record pause start time for duration calculation
      pauseStartTimeRef.current = Date.now();

      // Pause all recorders
      recordersRef.current.forEach((recorder, key) => {
        recorder.pause();
        console.log('[RecordingContext] Paused', key, 'recorder');
      });

      // Update recording status
      const updatedRecording: Recording = {
        ...currentRecording,
        status: 'paused'
      };

      setCurrentRecording(updatedRecording);
      setRecordingState('paused');
      indexedDBManager.updateRecording(updatedRecording);

      console.log('[RecordingContext] Recording paused');
    } catch (error) {
      console.error('[RecordingContext] Failed to pause recording:', error);
    }
  }, [recordingState, currentRecording]);

  /**
   * Resume recording - tracks paused time for accurate duration
   * Following industry pattern: accurate duration calculation excluding paused time
   */
  const resumeRecording = useCallback(async () => {
    if (recordingState !== 'paused' || !currentRecording) {
      console.warn('[RecordingContext] Cannot resume: Not currently paused');
      return;
    }

    try {
      console.log('[RecordingContext] Resuming recording:', currentRecording.id);

      // Calculate paused duration and add to total pausedTime
      if (pauseStartTimeRef.current) {
        const pausedDuration = Date.now() - pauseStartTimeRef.current;
        const updatedRecording: Recording = {
          ...currentRecording,
          pausedTime: currentRecording.pausedTime + pausedDuration,
          status: 'recording'
        };

        setCurrentRecording(updatedRecording);
        await indexedDBManager.updateRecording(updatedRecording);
        pauseStartTimeRef.current = null;

        console.log('[RecordingContext] Pause duration added:', {
          duration: pausedDuration,
          totalPausedTime: updatedRecording.pausedTime
        });
      }

      // Resume all recorders
      recordersRef.current.forEach((recorder, key) => {
        recorder.resume();
        console.log('[RecordingContext] Resumed', key, 'recorder');
      });

      setRecordingState('recording');
      console.log('[RecordingContext] Recording resumed');
    } catch (error) {
      console.error('[RecordingContext] Failed to resume recording:', error);
    }
  }, [recordingState, currentRecording]);

  // Update quality settings
  const updateQualitySettings = useCallback((settings: Partial<RecordingQualitySettings>) => {
    setQualitySettings((prev) => ({ ...prev, ...settings }));
    console.log('[RecordingContext] Quality settings updated:', settings);
  }, []);

  // ============================================================================
  // REMOVED: Dead code - addChunk() and getChunks()
  // These functions referenced uninitialized chunksBufferRef and were never exported
  // Chunk management is now handled by handleChunk() and getAllUploadChunks()
  // ============================================================================

  // Get recording duration
  // ============================================================================
  // RECORDING STATS & MANAGEMENT
  // ============================================================================

  /**
   * Get recording duration (accounts for paused time)
   * Following industry pattern: Zoom-style accurate duration excluding pauses
   */
  const getRecordingDuration = useCallback((): number => {
    // Use currentRecording if available, otherwise lastCompletedRecording
    const recording = currentRecording || lastCompletedRecording;
    if (!recording) return 0;

    const now = Date.now();
    let elapsed = 0;

    if (recordingState === 'recording' && currentRecording) {
      // Currently recording: time since start minus paused time
      elapsed = now - recording.startTime - recording.pausedTime;
    } else if (recordingState === 'paused' && currentRecording) {
      // Paused: time up to pause start minus paused time so far
      const currentPauseDuration = pauseStartTimeRef.current
        ? now - pauseStartTimeRef.current
        : 0;
      elapsed = (pauseStartTimeRef.current || now) - recording.startTime
        - recording.pausedTime - currentPauseDuration;
    } else if (recording.endTime) {
      // Stopped: total time minus paused time (GUARANTEED endTime from stopRecording)
      elapsed = recording.endTime - recording.startTime - recording.pausedTime;
    }

    return Math.max(0, elapsed);
  }, [currentRecording, lastCompletedRecording, recordingState]);

  /**
   * Get total size of current or last recording
   */
  const getTotalSize = useCallback(() => {
    const recording = currentRecording || lastCompletedRecording;
    return recording?.totalSize || 0;
  }, [currentRecording, lastCompletedRecording]);

  /**
   * Get all recordings in current session
   */
  const getAllRecordings = useCallback((): Recording[] => {
    return currentSession?.recordings || [];
  }, [currentSession]);

  /**
   * Get recording by ID
   */
  const getRecordingById = useCallback((id: string): Recording | null => {
    return currentSession?.recordings.find(r => r.id === id) || null;
  }, [currentSession]);

  /**
   * Get all upload recordings (for UI display)
   */
  const getAllUploadRecordings = useCallback(async (): Promise<Recording[]> => {
    if (!currentSession) return [];
    return await indexedDBManager.getSessionRecordings(currentSession.id);
  }, [currentSession]);

  // Upload controls
  const pauseUploads = useCallback(() => {
    uploadQueueRef.current.pause();
  }, []);

  const resumeUploads = useCallback(() => {
    uploadQueueRef.current.resume();
  }, []);

  const retryFailedUploads = useCallback(async () => {
    await uploadQueueRef.current.retryFailed();
  }, []);

  const clearCompletedUploads = useCallback(async () => {
    await uploadQueueRef.current.clearCompleted();
  }, []);

  const getAllUploadChunks = useCallback(async () => {
    return await uploadQueueRef.current.getAllChunks();
  }, []);

  const value: RecordingContextType = {
    // State
    recordingState,
    isRecording,
    currentSession,
    currentRecording,  // Currently active recording
    lastCompletedRecording,  // Last completed recording for UI
    qualitySettings,
    uploadTiming,
    uploadStats,
    recordingTitle,
    recordingMode,

    // Session controls (NEW)
    startSession,
    endSession,

    // Recording controls
    startRecording,
    stopRecording,
    pauseRecording,
    resumeRecording,
    addSourceToRecording, // ✅ NEW: Add source mid-recording
    replaceRecorderStream, // ✅ FIX #3: Replace stream after WebRTC reconnection
    uploadAndFinalizeRecording, // For manual upload retry scenarios

    // Settings
    updateQualitySettings,
    setUploadTiming,
    setRecordingTitle,
    setRecordingMode,

    // Recordings management (NEW)
    getAllRecordings,
    getRecordingById,

    // Upload controls
    pauseUploads,
    resumeUploads,
    retryFailedUploads,
    clearCompletedUploads,
    getAllUploadChunks,  // Keep for backward compatibility
    getAllUploadRecordings,  // NEW: Recordings-based display

    // Stats
    getRecordingDuration,
    getTotalSize,
  };

  return <RecordingContext.Provider value={value}>{children}</RecordingContext.Provider>;
}

export function useRecording() {
  const context = useContext(RecordingContext);
  if (context === undefined) {
    throw new Error('useRecording must be used within a RecordingProvider');
  }
  return context;
}
